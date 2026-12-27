//! A local computation with a bounded, per-subscription undo history.
use super::*;

#[derive(Debug, Clone, Default)]
pub struct State {
    current: Option<Quote>,
    previous: Vec<Quote>,
}

impl Handler for State {
    fn allows(&self, action: Action) -> bool {
        action != Action::EditionUndo || !self.previous.is_empty()
    }

    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        match cmd {
            Command::Quote { copies, inks } => {
                if let Some(q) = self.current.replace(quote(copies, inks)) {
                    if self.previous.len() == 16 {
                        self.previous.remove(0);
                    }
                    self.previous.push(q);
                }
            }
            Command::Undo {} => self.current = self.previous.pop(),
        }
        Ok(Change::to(Phase::Quoted))
    }

    fn view(&self, _: Context) -> Output {
        Output {
            quote: self.current,
        }
    }
}

pub fn quote(copies: u32, inks: u32) -> Quote {
    let cost = rules::quote(copies, inks);
    Quote {
        copies,
        inks,
        sheets: cost.sheets,
        impressions: cost.impressions,
        total_krw: cost.total_krw,
    }
}
