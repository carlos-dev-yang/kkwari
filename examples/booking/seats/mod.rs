use super::*;

#[derive(Clone, Debug, Default)]
pub struct State {
    seats: u32,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        match cmd {
            Command::Review { quantity } => {
                if quantity > 4 {
                    return Err(Rejection::InvalidInput);
                }
                self.seats = quantity;
                Ok(Change::to(Phase::SeatReview))
            }
            Command::Confirm {} => Ok(Change::to(Phase::SeatConfirmed)),
        }
    }

    fn view(&self, ctx: Context) -> Output {
        Output {
            seat_count: Some(self.seats),
            confirmed: Some(ctx.phase == Phase::SeatConfirmed),
        }
    }
}
