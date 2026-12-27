//! A quote cannot update a price. This separate operation needs a fresh
//! server-issued reference and an unchanged pricebook version.
use super::*;

#[derive(Default, Debug, Clone)]
pub struct State {
    seen: Option<Fact>,
    proposed: Option<u32>,
}

impl State {
    fn fact(&self) -> Result<&Fact, Rejection> {
        self.seen.as_ref().ok_or(Rejection::NotAllowed)
    }

    fn status(&self) -> Result<Request, Rejection> {
        Ok(Request::Status {
            reference: self.fact()?.reference.clone(),
        })
    }
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        Ok(match cmd {
            Command::Read { vendor_id } => {
                // Keep a confirmed value visible until its replacement arrives.
                // The pending frame never authorizes actions.
                Request::Read { vendor_id }.send(Phase::RateLoading)
            }
            Command::Change { unit_krw } => {
                self.proposed = Some(unit_krw);
                let f = self.fact()?;
                Request::Change {
                    vendor_id: f.vendor_id.clone(),
                    unit_krw,
                    revision: f.revision,
                    reference: f.reference.clone(),
                }
                .send(Phase::RateSaving)
            }
            Command::Status {} => self.status()?.send(Phase::RateUnknown),
        })
    }
    fn settle(&mut self, _: Context, effect: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let code = match reply {
            Ok(Reply::Read(f)) if !f.applied && effect.input["vendorId"] == f.vendor_id => {
                self.seen = Some(f);
                return Ok(Change::to(Phase::RateReady));
            }
            // The newly confirmed price is also a fresh review. Never reuse
            // the reference that was consumed by the write.
            Ok(Reply::Change(f))
                if f.applied
                    && f.reference == self.fact()?.reference
                    && f.next_reference != f.reference
                    && f.vendor_id == self.fact()?.vendor_id
                    && self.fact()?.revision.checked_add(1) == Some(f.revision)
                    && self.proposed == Some(f.unit_krw) =>
            {
                self.seen = Some(Fact {
                    vendor_id: f.vendor_id,
                    unit_krw: f.unit_krw,
                    revision: f.revision,
                    reference: f.next_reference,
                    applied: false,
                });
                self.proposed = None;
                return Ok(Change::to(Phase::RateReady));
            }
            // A receipt recovered later proves the old write only. It must
            // never enable a new write, even if no other editor is connected.
            Ok(Reply::Status(f))
                if f.applied
                    && f.reference == self.fact()?.reference
                    && f.vendor_id == self.fact()?.vendor_id
                    && self.fact()?.revision.checked_add(1) == Some(f.revision)
                    && self.proposed == Some(f.unit_krw) =>
            {
                self.seen = Some(f);
                self.proposed = None;
                return Ok(Change::to(Phase::RateChanged));
            }
            Err(code) => code,
            _ => Problem::InvalidResponse,
        };
        if !matches!(
            code,
            Problem::Forbidden | Problem::StaleResource | Problem::MismatchedInput
        ) {
            if effect.action == Action::RatesChange {
                return Ok(self
                    .status()?
                    .send(Phase::RateUnknown)
                    .after(150)
                    .error(code));
            }
            if effect.action == Action::RatesStatus {
                return Ok(Change::to(Phase::RateUnknown).error(code));
            }
        }
        *self = Self::default();
        Ok(Change::to(Phase::RateUnavailable).error(code))
    }
    fn expire(&mut self, ctx: Context, revision: u32) -> Option<Change> {
        if !matches!(ctx.phase, Phase::RateReady | Phase::RateChanged)
            || self.seen.as_ref()?.revision >= revision
        {
            return None;
        }
        *self = Self::default();
        Some(Change::to(Phase::RateUnavailable).error(Problem::StaleResource))
    }

    fn view(&self, ctx: Context) -> Output {
        Output {
            rate: self
                .seen
                .as_ref()
                .filter(|_| self.proposed.is_none() || ctx.phase == Phase::RateSaving)
                .map(|f| Price {
                    vendor_id: f.vendor_id.clone(),
                    unit_krw: f.unit_krw,
                }),
        }
    }
}
