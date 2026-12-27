use super::*;

const CAPACITY: u32 = 10_000;

#[derive(Debug, Clone, Default)]
pub struct State {
    count: u32,
}

impl Handler for State {
    fn allows(&self, action: Action) -> bool {
        action != Action::__Feature__Add || self.count < CAPACITY
    }

    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        match cmd {
            Command::Add { amount } => {
                if self.count + amount > CAPACITY {
                    return Err(Rejection::InvalidInput);
                }
                self.count += amount;
            }
            Command::Clear {} => self.count = 0,
        }
        Ok(Change::to(Phase::Counted))
    }

    fn view(&self, _: Context) -> Output {
        Output {
            __feature___count: Some(self.count),
        }
    }
}
