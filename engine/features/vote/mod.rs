//! The authority issues a draft. Only a receipt for that exact draft can
//! count as a vote. Losing the receipt permits a lookup, never a second vote.
use super::*;

#[derive(Clone, Debug, Default)]
pub struct State {
    receipt: Option<Receipt>,
}

impl Handler for State {
    fn allows(&self, action: Action) -> bool {
        // One issued receipt authorizes exactly one submit. Even with
        // remaining votes, a fresh selection and a new draft are required.
        action != Action::VoteSelect || self.receipt.as_ref().is_none_or(|r| r.used < r.limit)
    }

    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        Ok(match cmd {
            Command::Select {
                poll_id,
                candidate_id,
            } => {
                if self.receipt.as_ref().is_some_and(|r| r.poll_id != poll_id) {
                    return Err(Rejection::InvalidInput);
                }
                Request::Select {
                    poll_id,
                    candidate_id,
                }
                .send(Phase::VoteLoading)
            }
            Command::Submit {} => {
                let row = self.current()?;
                Request::Submit {
                    poll_id: row.poll_id.clone(),
                    candidate_id: row.candidate_id.clone(),
                    request_id: row.request_id.clone(),
                    resource_version: row.resource_version,
                }
                .send(Phase::VoteSending)
            }
            Command::Status {} => self.lookup()?.send(Phase::VoteChecking),
        })
    }

    fn settle(
        &mut self,
        _: Context,
        effect: &Effect,
        response: Result<Reply, Problem>,
    ) -> Decision {
        let receipt = match response {
            Ok(Reply::Select(row) | Reply::Submit(row) | Reply::Status(row)) => row,
            Err(code) => return self.failed(effect, code),
        };
        if !self.matches(&receipt, effect) {
            return self.failed(effect, Problem::InvalidResponse);
        }
        let phase = if receipt.applied {
            Phase::VoteRecorded
        } else if receipt.used == receipt.limit {
            Phase::VoteFull
        } else if effect.action == Action::VoteSelect {
            Phase::VoteSelected
        } else {
            return self.failed(effect, Problem::InvalidResponse);
        };
        self.receipt = Some(receipt);
        Ok(Change::to(phase))
    }

    fn view(&self, ctx: Context) -> Output {
        if matches!(ctx.phase, Phase::VoteLoading | Phase::VoteUnavailable) {
            return Output::default();
        }
        Output {
            ballot: self.receipt.as_ref().map(|r| Ballot {
                poll_id: r.poll_id.clone(),
                candidate_id: r.candidate_id.clone(),
                used: r.used,
                limit: r.limit,
                remaining: r.limit - r.used,
            }),
        }
    }

    fn guidance(&self, ctx: Context) -> Option<&'static str> {
        (ctx.phase == Phase::VoteUnknown).then_some("checkStatus")
    }
}

impl State {
    fn current(&self) -> Result<&Receipt, Rejection> {
        self.receipt.as_ref().ok_or(Rejection::NotAllowed)
    }
    fn lookup(&self) -> Result<Request, Rejection> {
        let row = self.current()?;
        Ok(Request::Status {
            poll_id: row.poll_id.clone(),
            request_id: row.request_id.clone(),
        })
    }
    fn matches(&self, r: &Receipt, effect: &Effect) -> bool {
        if !matches!(r.limit, 1 | 3) || r.used > r.limit || effect.input["pollId"] != r.poll_id {
            return false;
        }
        if effect.action == Action::VoteSelect {
            return !r.applied
                && effect.input["candidateId"] == r.candidate_id
                && self.receipt.as_ref().is_none_or(|old| {
                    old.request_id != r.request_id
                        && old.poll_id == r.poll_id
                        && old.resource_version <= r.resource_version
                        && old.used <= r.used
                });
        }
        self.receipt.as_ref().is_some_and(|old| {
            old.request_id == r.request_id
                && old.poll_id == r.poll_id
                && old.candidate_id == r.candidate_id
                && old.limit == r.limit
                && old.used <= r.used
                && old.resource_version <= r.resource_version
                && if old.applied {
                    r.applied && r.used == old.used && r.resource_version == old.resource_version
                } else if r.applied {
                    r.used == old.used + 1 && r.resource_version > old.resource_version
                } else {
                    true
                }
        })
    }

    fn failed(&mut self, effect: &Effect, code: Problem) -> Decision {
        if code == Problem::Forbidden {
            self.receipt = None;
            return Ok(Change::to(Phase::VoteRevoked).error(code));
        }
        let next = match effect.action {
            Action::VoteSubmit => self.lookup()?.send(Phase::VoteUnknown).after(180),
            Action::VoteStatus => Change::to(Phase::VoteUnknown),
            _ => Change::to(Phase::VoteUnavailable),
        };
        Ok(next.error(code))
    }
}
