//! The service sends facts. A matching response, operation key and resource
//! version are required before the engine can advance to a new phase.
use super::*;
impl Outcome {
    pub fn phase(self) -> Phase {
        match self {
            Self::Proposed => Phase::AwaitingConfirmation,
            Self::Booked => Phase::Confirmed,
            Self::Rejected | Self::Expired => Phase::Closed,
            Self::Full => Phase::Conflict,
        }
    }
}

impl Fact {
    pub fn phase(&self) -> Phase {
        if let Some(op) = &self.operation {
            op.outcome.phase()
        } else if self.workshop.remaining_seats == 0 {
            Phase::SoldOut
        } else {
            Phase::Ready
        }
    }

    pub fn key(&self) -> Option<&str> {
        self.operation
            .as_ref()
            .map(|x| x.operation_id.as_str())
            .or(self.draft_id.as_deref())
    }

    // Do not associate replies from another job with this subscription.
    pub fn valid_for(&self, effect: &Effect, scope: Scope, previous: Option<&Fact>) -> bool {
        let w = &self.workshop;
        if effect.input["workshopId"].as_str() != Some(&w.workshop_id)
            || previous.is_some_and(|p| p.workshop.resource_version > w.resource_version)
        {
            return false;
        }
        if scope == Scope::Public {
            return self.operation.is_none() && self.draft_id.is_none();
        }
        if self.key().is_none()
            || effect
                .input
                .get("operationId")
                .is_some_and(|k| k.as_str() != self.key())
            || previous.is_some_and(|p| p.key() != self.key())
        {
            return false;
        }

        let Some(op) = &self.operation else {
            return previous.is_none_or(|p| p.operation.is_none()) && !effect.is_write();
        };
        if op.workshop_id != w.workshop_id
            || self.draft_id.is_some()
            || op.resource_version > w.resource_version
            || (op.outcome == Outcome::Proposed && op.expires_at <= self.checked_at)
            || (op.outcome == Outcome::Booked && op.resource_version >= w.resource_version)
            || (scope != Scope::Review && op.proposal_id.is_some())
            || (scope == Scope::Review
                && op.outcome == Outcome::Proposed
                && op.proposal_id.is_none())
        {
            return false;
        }
        if let Some(old) = previous.and_then(|p| p.operation.as_ref())
            && (old.resource_version != op.resource_version
                || old.expires_at != op.expires_at
                || (old.outcome != Outcome::Proposed && old.outcome != op.outcome)
                || (op.outcome == Outcome::Proposed && old.proposal_id != op.proposal_id))
        {
            return false;
        }
        !matches!(
            effect.action,
            Action::BookingConfirm | Action::BookingDecline
        ) || op.outcome != Outcome::Proposed
    }
}
