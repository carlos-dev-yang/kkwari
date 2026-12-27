use super::*;

#[derive(Default, Debug, Clone)]
pub struct State {
    quote: Option<Quote>,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        self.quote = None;
        let Command::Lookup { title } = cmd;
        Ok(Request::Lookup {
            term: title,
            include_held: true,
            limit: 1,
        }
        .send(Phase::Reading))
    }

    fn settle(&mut self, _: Context, effect: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let problem = match reply {
            Ok(Reply::Lookup(item))
                if effect.input["term"] == item.title && item.held <= item.on_hand =>
            {
                self.quote = Some(Quote {
                    title: item.title,
                    available: item.on_hand - item.held,
                });
                return Ok(Change::to(Phase::Ready));
            }
            Ok(_) => Problem::InvalidResponse,
            Err(code) => code,
        };
        Ok(Change::to(Phase::Unavailable).error(problem))
    }

    fn view(&self, _: Context) -> Output {
        Output {
            stock_item: self.quote.clone(),
        }
    }
}
