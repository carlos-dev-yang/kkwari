use super::*;

#[derive(Clone, Debug, Default)]
pub struct State {
    last: Option<Layout>,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, Command::Plan { pages }: Command) -> Decision {
        if pages > 48 {
            return Err(Rejection::InvalidInput);
        }
        let sheets = pages.div_ceil(4);
        self.last = Some(Layout {
            sheets,
            blanks: 4 * sheets - pages,
        });
        Ok(Change::to(Phase::Planned))
    }

    fn view(&self, _: Context) -> Output {
        Output {
            layout: self.last.clone(),
        }
    }
}
