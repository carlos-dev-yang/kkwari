use super::*;

const CAPACITY: u32 = 4;

#[derive(Clone, Debug, Default)]
pub struct State {
    seats: Option<u32>,
    declined: Option<u32>,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        match cmd {
            Command::Review { quantity } if quantity > CAPACITY => {
                // Keep the reviewed count, but retire its confirmation offer.
                self.declined = Some(quantity);
                Ok(Change::to(Phase::SeatDeclined).error(Problem::Unavailable))
            }
            Command::Review { quantity } => {
                self.declined = None;
                self.seats = Some(quantity);
                Ok(Change::to(Phase::SeatReview))
            }
            Command::Confirm {} => Ok(Change::to(Phase::SeatConfirmed)),
        }
    }

    fn view(&self, ctx: Context) -> Output {
        Output {
            seat_count: self.seats,
            confirmed: Some(ctx.phase == Phase::SeatConfirmed),
            requested: self.declined,
            capacity: self.declined.map(|_| CAPACITY),
            reason: self.declined.map(|_| "CAPACITY_EXCEEDED".into()),
            retryable: self.declined.map(|_| false),
        }
    }
}
