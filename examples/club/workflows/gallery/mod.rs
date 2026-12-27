//! Push packets and write receipts use the same typed facts. Only a matching
//! receipt may resolve an outstanding write. There is no renderer clock.
use super::*;

#[derive(Debug, Clone)]
enum Pending {
    Vote(String),
    Timer(u32),
    Finish,
    Next,
}

#[derive(Debug, Default, Clone)]
pub struct State {
    current: Option<Packet>,
    pending: Option<Pending>,
}

impl Packet {
    fn total(&self) -> u32 {
        self.works.iter().map(|a| a.votes).sum()
    }
    fn coherent(&self) -> bool {
        self.turn <= self.revision
            && self.round <= self.turn
            && self.next_reference != "read"
            && self.next_reference != self.reference
            && (self.timed && self.open) == (self.remaining > 0)
            && self.works.len() == 3
            && self.total() <= 1_000_000
            && self.works.iter().enumerate().all(|(i, a)| {
                a.sku != "none"
                    && !a.title.trim().is_empty()
                    && !self.works[..i].iter().any(|b| b.sku == a.sku)
            })
            && (self.choice == "none"
                || self
                    .works
                    .iter()
                    .any(|a| a.sku == self.choice && a.votes > 0))
    }
    fn can_cast(&self, sku: &str) -> bool {
        self.open && sku != self.choice
    }
    fn poll(&self) -> Poll {
        let total = self.total();
        let best = self.works.iter().map(|a| a.votes).max().unwrap_or_default();
        let works: Vec<_> = self
            .works
            .iter()
            .map(|a| Artwork {
                sku: a.sku.clone(),
                title: a.title.clone(),
                votes: a.votes,
                percent: (a.votes * 100 + total / 2).checked_div(total).unwrap_or(0),
                leader: !self.open && best > 0 && a.votes == best,
                can_cast: self.can_cast(&a.sku),
            })
            .collect();
        Poll {
            sequence: self.revision,
            turn: self.turn,
            round: self.round,
            open: self.open,
            timed: self.timed,
            remaining: self.remaining,
            choice: self.choice.clone(),
            total,
            leaders: works.iter().filter(|a| a.leader).count() as u32,
            works,
        }
    }
    fn follows(&self, old: &Self) -> bool {
        if self.revision < old.revision || self.turn < old.turn || self.round < old.round {
            return false;
        }
        if self.turn == old.turn
            && (self.choice != old.choice
                || self.next_reference != old.next_reference
                || self.round != old.round
                || self.open != old.open
                || self.timed != old.timed)
        {
            return false;
        }
        if self.round == old.round
            && ((!old.open && self.open)
                || old.timed && !self.timed
                || old.timed && self.remaining > old.remaining
                || self.total() < old.total()
                || !self
                    .works
                    .iter()
                    .zip(&old.works)
                    .all(|(a, b)| a.sku == b.sku && a.title == b.title))
        {
            return false;
        }
        self.revision != old.revision
            || (self.turn == old.turn
                && self.remaining == old.remaining
                && self
                    .works
                    .iter()
                    .zip(&old.works)
                    .all(|(a, b)| a.votes == b.votes))
    }
}

impl State {
    fn fact(&self) -> Result<&Packet, Rejection> {
        self.current.as_ref().ok_or(Rejection::NotAllowed)
    }
    fn matches(&self, p: &Packet) -> bool {
        if !p.coherent() || self.current.as_ref().is_some_and(|old| !p.follows(old)) {
            return false;
        }
        let Some(op) = &self.pending else {
            return p.outcome == "read" && p.reference == "read";
        };
        let Some(old) = &self.current else {
            return false;
        };
        if p.reference != old.next_reference || p.turn <= old.turn || p.revision <= old.revision {
            return false;
        }
        match op {
            Pending::Vote(sku) => {
                p.outcome == "cast" && p.choice == *sku && p.open && p.round == old.round
            }
            Pending::Timer(seconds) => {
                p.outcome == "timer" && p.open && p.remaining == *seconds && p.round == old.round
            }
            Pending::Finish => p.outcome == "finish" && !p.open && p.round == old.round,
            Pending::Next => {
                p.outcome == "next"
                    && p.open
                    && !p.timed
                    && p.total() == 0
                    && old.round.checked_add(1) == Some(p.round)
            }
        }
    }
    fn lookup(&self) -> Result<Request, Rejection> {
        let reference = self.fact()?.next_reference.clone();
        Ok(match self.pending {
            Some(Pending::Vote(_)) => Request::Status { reference },
            Some(_) => Request::Audit { reference },
            None => return Err(Rejection::NotAllowed),
        })
    }
}

impl Handler for State {
    fn allows(&self, action: Action) -> bool {
        let p = self.current.as_ref();
        match action {
            Action::GalleryCast | Action::GalleryFinish => p.is_some_and(|p| p.open),
            Action::GalleryTimer => p.is_some_and(|p| p.open && !p.timed),
            Action::GalleryNext => p.is_some_and(|p| !p.open),
            Action::GalleryStatus => matches!(self.pending, Some(Pending::Vote(_))),
            Action::GalleryAudit => matches!(
                self.pending,
                Some(Pending::Timer(_) | Pending::Next | Pending::Finish)
            ),
            _ => true,
        }
    }
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        match cmd {
            Command::Read {} => return Ok(Request::Read {}.send(Phase::GalleryLoading)),
            Command::Audit {} | Command::Status {} => {
                return Ok(self.lookup()?.send(Phase::GalleryUnknown));
            }
            _ => (),
        }
        let p = self.fact()?;
        let (reference, round, turn) = (p.next_reference.clone(), p.round, p.turn);
        let (intent, request) = match cmd {
            Command::Cast { sku } => {
                if !p.works.iter().any(|a| a.sku == sku) {
                    return Err(Rejection::InvalidInput);
                }
                if !p.can_cast(&sku) {
                    return Err(Rejection::NotAllowed);
                }
                (
                    Pending::Vote(sku.clone()),
                    Request::Cast {
                        reference,
                        round,
                        turn,
                        sku,
                    },
                )
            }
            Command::Timer { seconds } => {
                if seconds < 5 {
                    return Err(Rejection::InvalidInput);
                }
                (
                    Pending::Timer(seconds),
                    Request::Timer {
                        reference,
                        round,
                        turn,
                        seconds,
                    },
                )
            }
            Command::Finish {} => (
                Pending::Finish,
                Request::Finish {
                    reference,
                    round,
                    turn,
                },
            ),
            Command::Next {} => (
                Pending::Next,
                Request::Next {
                    reference,
                    round,
                    turn,
                },
            ),
            _ => return Err(Rejection::NotAllowed),
        };
        self.pending = Some(intent);
        Ok(request.send(Phase::GallerySaving))
    }

    fn settle(&mut self, ctx: Context, _: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let code = match reply {
            Ok(
                Reply::Read(p)
                | Reply::Cast(p)
                | Reply::Timer(p)
                | Reply::Finish(p)
                | Reply::Next(p)
                | Reply::Status(p)
                | Reply::Audit(p),
            ) if self.matches(&p) => {
                self.pending = None;
                self.current = Some(p);
                return Ok(Change::to(Phase::GalleryReady));
            }
            Err(code) => code,
            _ => Problem::InvalidResponse,
        };
        if matches!(
            code,
            Problem::InvalidResponse
                | Problem::Unavailable
                | Problem::Transport
                | Problem::RateLimited
        ) {
            if ctx.phase == Phase::GallerySaving {
                return Ok(self
                    .lookup()?
                    .send(Phase::GalleryUnknown)
                    .after(100)
                    .error(code));
            }
            if ctx.phase == Phase::GalleryUnknown {
                return Ok(Change::to(Phase::GalleryUnknown).error(code));
            }
        }
        self.pending = None;
        if code == Problem::Forbidden {
            self.current = None;
        }
        Ok(Change::to(Phase::GalleryStale).error(code))
    }

    fn view(&self, _: Context) -> Output {
        Output {
            poll: self.current.as_ref().map(Packet::poll),
        }
    }
}
