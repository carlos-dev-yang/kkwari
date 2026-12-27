//! One estimate owns a print calculation, a market snapshot and a save receipt.
//! Reusing a rule grants no permission to execute the other workflow's commands.
use super::*;
use linked::{edition, supply};

#[derive(Debug, Clone)]
struct Draft {
    reference: String,
    revision: u32,
    estimate: Estimate,
}

impl Draft {
    fn price(page: Market, effect: &Effect) -> Result<Self, Problem> {
        let Market {
            copies,
            inks,
            reference,
            revision,
            offers,
        } = page;
        if effect.input["copies"] != copies || effect.input["inks"] != inks {
            return Err(Problem::InvalidResponse);
        }
        let print = edition::quote(copies, inks);
        let packs = print.impressions.div_ceil(100);
        let market = supply::Market::new(
            offers
                .into_iter()
                .map(|o| supply::Offer {
                    vendor_id: o.vendor_id,
                    unit_krw: o.unit_krw,
                    delivery_krw: o.delivery_krw,
                    inventory: o.inventory,
                })
                .collect(),
        )
        .ok_or(Problem::InvalidResponse)?;
        let (vendor, ink_krw) = market
            .rank(packs)
            .into_iter()
            .next()
            .ok_or(Problem::Unavailable)?;
        Ok(Self {
            reference,
            revision,
            estimate: Estimate {
                copies,
                inks,
                packs,
                vendor_id: vendor.to_owned(),
                sheets: print.sheets,
                impressions: print.impressions,
                print_krw: print.total_krw,
                ink_krw,
                total_krw: print.total_krw + ink_krw,
            },
        })
    }
    fn matches(&self, r: &Receipt) -> bool {
        r.saved
            && r.reference == self.reference
            && r.revision == self.revision
            && r.copies == self.estimate.copies
            && r.inks == self.estimate.inks
    }
    fn lookup(&self) -> Request {
        Request::Status {
            reference: self.reference.clone(),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct State {
    print_run: Option<PrintRun>,
    draft: Option<Draft>,
}
impl State {
    fn current(&self) -> Result<&Draft, Rejection> {
        self.draft.as_ref().ok_or(Rejection::NotAllowed)
    }
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        Ok(match cmd {
            Command::Estimate { copies, inks } => {
                self.print_run = Some(PrintRun { copies, inks });
                self.draft = None;
                Request::Estimate { copies, inks }.send(Phase::PressLoading)
            }
            Command::Save {} => {
                let d = self.current()?;
                Request::Save {
                    reference: d.reference.clone(),
                    revision: d.revision,
                    copies: d.estimate.copies,
                    inks: d.estimate.inks,
                }
                .send(Phase::PressSaving)
            }
            Command::Status {} => self.current()?.lookup().send(Phase::PressChecking),
        })
    }

    fn settle(&mut self, _: Context, effect: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let code = match reply {
            Ok(Reply::Estimate(page)) => match Draft::price(page, effect) {
                Ok(draft) => {
                    self.draft = Some(draft);
                    return Ok(Change::to(Phase::PressReady));
                }
                Err(e) => e,
            },
            Ok(Reply::Save(r) | Reply::Status(r)) => {
                if self.current()?.matches(&r) {
                    return Ok(Change::to(Phase::PressSaved));
                }
                Problem::InvalidResponse
            }
            Err(e) => e,
        };
        let next = match (effect.action, code) {
            (_, Problem::Forbidden | Problem::StaleResource | Problem::MismatchedInput) => None,
            (Action::PressSave, _) => Some(
                self.current()?
                    .lookup()
                    .send(Phase::PressUnknown)
                    .after(150),
            ),
            (Action::PressStatus, _) => Some(Change::to(Phase::PressUnknown)),
            _ => None,
        };
        Ok(next
            .unwrap_or_else(|| {
                self.draft = None;
                Change::to(Phase::PressUnavailable)
            })
            .error(code))
    }

    fn expire(&mut self, ctx: Context, revision: u32) -> Option<Change> {
        if ctx.phase != Phase::PressReady || self.draft.as_ref()?.revision >= revision {
            return None;
        }
        self.draft = None;
        Some(Change::to(Phase::PressUnavailable).error(Problem::StaleResource))
    }

    fn view(&self, ctx: Context) -> Output {
        Output {
            print_run: self.print_run,
            estimate: self.draft.as_ref().map(|d| d.estimate.clone()),
            receipt_id: self
                .draft
                .as_ref()
                .filter(|_| ctx.phase == Phase::PressSaved)
                .map(|d| d.reference.clone()),
        }
    }
}
