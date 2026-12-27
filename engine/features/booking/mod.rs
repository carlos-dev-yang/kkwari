//! Preparation, approval and ambiguity resolution live in this feature.
//! Every write is built from the last validated service observation.
use super::*;
mod fact;

const BACKOFF_MS: [u32; 2] = [250, 750];

#[derive(Clone, Debug, Default)]
pub struct State {
    fact: Option<Fact>,
    propose_after_read: bool,
    attempts: u8,
    last_error: Option<Problem>,
}

impl Handler for State {
    fn dispatch(&mut self, ctx: Context, cmd: Command) -> Decision {
        self.attempts = 0;
        self.last_error = None;
        match cmd {
            Command::Read { workshop_id } => {
                self.check_id(&workshop_id)?;
                Ok(Request::Read { workshop_id }.send(Phase::Loading))
            }
            Command::Prepare {
                workshop_id,
                quantity,
            } => {
                self.check_id(&workshop_id)?;
                if quantity != 1 {
                    return Err(Rejection::InvalidInput);
                }
                if ctx.phase == Phase::Blank {
                    self.propose_after_read = true;
                    Ok(Request::Read { workshop_id }.send(Phase::Loading))
                } else {
                    self.propose()
                }
            }
            Command::Confirm {} | Command::Decline {} => {
                let op = self
                    .fact
                    .as_ref()
                    .and_then(|f| f.operation.as_ref())
                    .ok_or(Rejection::NotAllowed)?;
                let workshop_id = op.workshop_id.clone();
                let operation_id = op.operation_id.clone();
                let proposal_id = op.proposal_id.clone().ok_or(Rejection::NotAllowed)?;
                let resource_version = op.resource_version;
                Ok(if matches!(cmd, Command::Confirm {}) {
                    Request::Confirm {
                        workshop_id,
                        operation_id,
                        proposal_id,
                        resource_version,
                    }
                    .send(Phase::Submitting)
                } else {
                    Request::Decline {
                        workshop_id,
                        operation_id,
                        proposal_id,
                        resource_version,
                    }
                    .send(Phase::Declining)
                })
            }
            Command::Status { workshop_id } => {
                self.check_id(&workshop_id)?;
                let phase = if uncertain(ctx.phase) {
                    ctx.phase
                } else {
                    Phase::Loading
                };
                let operation_id = self.fact.as_ref().and_then(|f| f.key()).map(str::to_owned);
                Ok(Request::Status {
                    workshop_id,
                    operation_id,
                }
                .send(phase))
            }
        }
    }

    fn settle(
        &mut self,
        ctx: Context,
        effect: &Effect,
        response: Result<Reply, Problem>,
    ) -> Decision {
        let fact = match response {
            Ok(
                Reply::Read(row)
                | Reply::Status(row)
                | Reply::Prepare(row)
                | Reply::Confirm(row)
                | Reply::Decline(row),
            ) => row,
            Err(code) => return self.failed(ctx, effect, code),
        };
        if !fact.valid_for(effect, ctx.scope, self.fact.as_ref()) {
            return self.failed(ctx, effect, Problem::InvalidResponse);
        }
        // A read that hasn't caught up with a write isn't a negative receipt.
        if (ctx.phase == Phase::RecoveringProposal && fact.operation.is_none())
            || (ctx.phase == Phase::OutcomeUnknown
                && fact
                    .operation
                    .as_ref()
                    .is_none_or(|o| o.outcome == Outcome::Proposed))
        {
            return self.recover(ctx.phase);
        }
        self.last_error = None;
        let prepare = core::mem::take(&mut self.propose_after_read);
        let phase = fact.phase();
        self.fact = Some(fact);
        if prepare && phase == Phase::Ready {
            self.propose()
        } else {
            Ok(Change::to(phase))
        }
    }

    fn view(&self, _: Context) -> Output {
        let f = self.fact.as_ref();
        Output {
            workshop: f.map(|f| f.workshop.clone()),
            checked_at: f.map(|f| f.checked_at),
            operation: f.and_then(|f| f.operation.clone()),
        }
    }

    fn guidance(&self, ctx: Context) -> Option<&'static str> {
        match ctx.phase {
            Phase::AwaitingConfirmation => Some("reviewProposal"),
            Phase::RecoveringProposal | Phase::OutcomeUnknown => Some("checkStatus"),
            Phase::Revoked => Some("authenticate"),
            Phase::Unavailable => Some("refresh"),
            _ => None,
        }
    }
}

fn uncertain(p: Phase) -> bool {
    matches!(p, Phase::RecoveringProposal | Phase::OutcomeUnknown)
}

impl State {
    fn check_id(&self, id: &str) -> Result<(), Rejection> {
        if self
            .fact
            .as_ref()
            .is_some_and(|f| f.workshop.workshop_id != id)
        {
            return Err(Rejection::InvalidInput);
        }
        Ok(())
    }
    fn propose(&self) -> Decision {
        let fact = self.fact.as_ref().ok_or(Rejection::NotAllowed)?;
        Ok(Request::Prepare {
            workshop_id: fact.workshop.workshop_id.clone(),
            quantity: 1,
            operation_id: fact.draft_id.clone().ok_or(Rejection::NotAllowed)?,
            resource_version: fact.workshop.resource_version,
        }
        .send(Phase::Preparing))
    }
    fn recover(&mut self, phase: Phase) -> Decision {
        let mut next = Change::to(phase);
        if let Some(&delay) = BACKOFF_MS.get(self.attempts as usize) {
            self.attempts += 1;
            let fact = self.fact.as_ref().ok_or(Rejection::InvalidEffect)?;
            next = Request::Status {
                workshop_id: fact.workshop.workshop_id.clone(),
                operation_id: fact.key().map(str::to_owned),
            }
            .send(phase)
            .after(delay);
        }
        if let Some(code) = self.last_error {
            next = next.error(code)
        }
        Ok(next)
    }
    fn failed(&mut self, ctx: Context, effect: &Effect, code: Problem) -> Decision {
        self.last_error = Some(code);
        self.propose_after_read = false;
        if code == Problem::Forbidden {
            self.fact = None;
            return Ok(Change::to(Phase::Revoked).error(code));
        }
        if code == Problem::Incompatible {
            return Ok(Change::to(Phase::Unavailable).error(code));
        }
        if uncertain(ctx.phase) {
            self.recover(ctx.phase)
        } else if effect.is_write() {
            self.recover(if effect.action == Action::BookingPrepare {
                Phase::RecoveringProposal
            } else {
                Phase::OutcomeUnknown
            })
        } else {
            Ok(Change::to(Phase::Unavailable).error(code))
        }
    }
}
