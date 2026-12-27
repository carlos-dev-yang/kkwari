use super::*;

#[derive(Default, Debug, Clone)]
pub struct State {
    item: Option<Item>,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        self.item = None;
        match cmd {
            Command::Read { item_id } => Ok(Request::Read { item_id }.send(Phase::Reading)),
        }
    }

    fn settle(&mut self, _: Context, effect: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let problem = match reply {
            Ok(Reply::Read(row)) if effect.input["itemId"] == row.item_id => {
                self.item = Some(row);
                return Ok(Change::to(Phase::Ready));
            }
            Ok(Reply::Read(_)) => Problem::InvalidResponse,
            Err(code) => code,
        };
        Ok(Change::to(Phase::Unavailable).error(problem))
    }

    fn view(&self, _: Context) -> Output {
        Output {
            __feature___item: self.item.clone(),
        }
    }
}
