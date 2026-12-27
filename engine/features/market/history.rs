//! One bounded page. A cursor links the exact preceding ID, account range
//! and number left. A date is not an order key, even across different days.
use super::*;

fn sequence(id: &str) -> Option<u32> {
    let n = id.strip_prefix('F')?.parse::<u32>().ok()?;
    (n > 0 && id == format!("F{n:06}")).then_some(n)
}

fn valid_range(range: &str) -> bool {
    range.len() == 32
        && range
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn boundary(cursor: &str) -> Option<(&str, u32, u32)> {
    let (range, tail) = cursor.split_once('_')?;
    let (before, remaining) = tail.split_once('_')?;
    let left = remaining.parse::<u32>().ok()?;
    let id = sequence(before)?;
    (valid_range(range) && left > 0 && remaining == left.to_string()).then_some((range, id, left))
}

pub(super) fn request(cursor: String) -> Decision {
    if cursor != "first" && boundary(&cursor).is_none() {
        return Err(Rejection::InvalidInput);
    }
    Ok(Request::History { cursor }.send(Phase::MarketHistoryLoading))
}

impl OrderPage {
    fn matches(&self, effect: &Effect) -> bool {
        if effect.input["cursor"] != self.cursor
            || !valid_range(&self.range_id)
            || self.entries.len() != self.remaining.min(30) as usize
        {
            return false;
        }
        let mut previous = None;
        if self.cursor != "first" {
            let Some((range, before, remaining)) = boundary(&self.cursor) else {
                return false;
            };
            if range != self.range_id || remaining != self.remaining {
                return false;
            }
            previous = Some(before);
        }
        for order in &self.entries {
            let Some(id) = sequence(&order.order_number) else {
                return false;
            };
            if previous.is_some_and(|last| id >= last) || order.amount_krw == 0 {
                return false;
            }
            previous = Some(id);
        }
        match (
            self.remaining - self.entries.len() as u32,
            &self.next_cursor,
        ) {
            (0, None) => true,
            (left, Some(next)) => boundary(next).is_some_and(|(range, before, remaining)| {
                range == self.range_id && Some(before) == previous && remaining == left
            }),
            _ => false,
        }
    }
}

impl State {
    pub(super) fn receive_history(
        &mut self,
        effect: &Effect,
        reply: Result<Reply, Problem>,
    ) -> Decision {
        let code = match reply {
            Ok(Reply::History(page)) if page.matches(effect) => {
                self.history = Some(page);
                return Ok(Change::to(Phase::MarketHistory));
            }
            Err(code) => code,
            _ => Problem::InvalidResponse,
        };
        Ok(Change::to(Phase::MarketHistoryFailed).error(code))
    }
}
