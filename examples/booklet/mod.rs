use super::*;

const CAPACITY: u32 = 48;

#[derive(Clone, Debug, Default)]
pub struct State {
    last: Option<Layout>,
    declined: Option<u32>,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, Command::Plan { pages }: Command) -> Decision {
        if pages > CAPACITY {
            self.declined = Some(pages);
            return Ok(Change::to(Phase::Declined).error(Problem::Unavailable));
        }
        self.declined = None;
        let sheets = pages.div_ceil(4);
        self.last = Some(Layout {
            planned_pages: pages,
            sheets,
            blanks: 4 * sheets - pages,
        });
        Ok(Change::to(Phase::Planned))
    }

    fn view(&self, _: Context) -> Output {
        Output {
            layout: self.last,
            binder_limit: self.declined.map(|requested| BinderLimit {
                requested,
                capacity: CAPACITY,
                reason: "CAPACITY_EXCEEDED".into(),
                retryable: false,
            }),
        }
    }
}
