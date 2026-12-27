//! Push packets and write receipts use the same typed facts. Only a matching
//! receipt may confirm an outstanding write. There is no renderer clock.
use super::*;

#[derive(Debug, Clone, PartialEq, Eq)]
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
    // Unlike a refresh, a stored receipt records the exact operation
    // that advanced this actor's turn, even after a later round has opened.
    fn receipt(&self, old: &Self) -> Option<Pending> {
        if self.reference != old.next_reference
            || self.turn != self.revision
            || self.revision <= old.revision
        {
            return None;
        }
        if !old.open {
            return (self.outcome == "next"
                && self.open
                && !self.timed
                && self.total() == 0
                && old.round.checked_add(1) == Some(self.round))
            .then_some(Pending::Next);
        }
        if self.round != old.round {
            return None;
        }
        match self.outcome.as_str() {
            "cast"
                if self.open
                    && self.timed == old.timed
                    && self.choice != "none"
                    && self.choice != old.choice
                    && (old.choice != "none" || self.total() > old.total()) =>
            {
                Some(Pending::Vote(self.choice.clone()))
            }
            "timer"
                if self.open && !old.timed && self.remaining >= 5 && self.choice == old.choice =>
            {
                Some(Pending::Timer(self.remaining))
            }
            "finish" if !self.open && self.timed == old.timed && self.choice == old.choice => {
                Some(Pending::Finish)
            }
            _ => None,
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
    fn validate(&self, p: &Packet, lookup: bool) -> Result<(), Problem> {
        let invalid = Problem::InvalidResponse;
        if !p.coherent() || self.current.as_ref().is_some_and(|old| !p.follows(old)) {
            return Err(invalid);
        }
        let Some(expected) = &self.pending else {
            return (p.outcome == "read" && p.reference == "read")
                .then_some(())
                .ok_or(invalid);
        };
        let actual = p
            .receipt(self.current.as_ref().ok_or(invalid)?)
            .ok_or(invalid)?;
        if *expected == actual {
            return Ok(());
        }
        // Two tabs share the actor's turn. Only the receipt lookup can prove
        // another eligible intent consumed it. Never confirm the losing tab.
        let same_role = matches!(expected, Pending::Vote(_)) == matches!(actual, Pending::Vote(_));
        if lookup && same_role {
            return Err(Problem::StaleResource);
        }
        Err(invalid)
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
            ) => match self.validate(&p, ctx.phase == Phase::GalleryUnknown) {
                Ok(()) => {
                    self.pending = None;
                    self.current = Some(p);
                    return Ok(Change::to(Phase::GalleryReady));
                }
                Err(code) => code,
            },
            Err(code) => code,
        };
        if ctx.phase == Phase::GallerySaving && code.write_uncertain() {
            return Ok(self
                .lookup()?
                .send(Phase::GalleryUnknown)
                .after(100)
                .error(code));
        }
        if ctx.phase == Phase::GalleryUnknown && code.receipt_pending() {
            return Ok(Change::to(Phase::GalleryUnknown).error(code));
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
