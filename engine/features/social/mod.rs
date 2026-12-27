//! Keep compose drafts in the renderer. Meaning, order, target ownership and
//! write reconciliation are properties of the independent workflow.
use super::*;

#[derive(Debug, Clone, Default)]
pub struct State {
    feed: Option<Packet>,
    popular: bool,
    pending: Option<Intent>,
}
#[derive(Debug, Clone)]
enum Intent {
    Publish { body: String, sku: String },
    Like(String, bool),
    Comment(String, String),
    Delete(String),
}
fn clean(s: String) -> Result<String, Rejection> {
    let text = s.trim();
    if text.is_empty()
        || text.chars().any(|ch| {
            (ch.is_control() && ch != '\n')
                || matches!(ch,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'|'\u{fffd}')
        })
    {
        return Err(Rejection::InvalidInput);
    }
    Ok(text.to_owned())
}

impl Packet {
    fn entry(&self, id: &str) -> Option<&Post> {
        self.posts.iter().find(|p| p.post_id == id)
    }
    fn known(&self, sku: &str) -> bool {
        sku == "none" || self.works.iter().any(|w| w.sku == sku)
    }
    fn consistent(&self) -> bool {
        self.next_reference != self.reference
            && self.next_reference != "read"
            && self
                .works
                .iter()
                .enumerate()
                .all(|(i, p)| p.sku != "none" && !self.works[..i].iter().any(|w| w.sku == p.sku))
            && self.posts.iter().enumerate().all(|(i, p)| {
                self.known(&p.sku)
                    && (!p.liked || p.likes > 0)
                    && !self.posts[..i].iter().any(|q| p.post_id == q.post_id)
                    && self
                        .comments
                        .iter()
                        .filter(|r| r.post_id == p.post_id)
                        .count()
                        == p.reply_count.min(4) as usize
            })
            && self.comments.iter().enumerate().all(|(i, c)| {
                self.entry(&c.post_id).is_some()
                    && !self.comments[..i]
                        .iter()
                        .any(|r| r.comment_id == c.comment_id)
            })
    }
    fn timeline(&self, popular: bool) -> Timeline {
        let mut works = self.works.clone();
        works.sort_by_key(|work| core::cmp::Reverse(work.mentions));
        let mut posts = self
            .posts
            .iter()
            .map(|p| Entry {
                post_id: p.post_id.clone(),
                author: p.author.clone(),
                avatar: p.avatar.clone(),
                posted_at: p.posted_at,
                body: p.body.clone(),
                sku: p.sku.clone(),
                photo: p.photo.clone(),
                can_delete: p.mine,
                likes: p.likes,
                liked: p.liked,
                reply_count: p.reply_count,
            })
            .collect::<Vec<_>>();
        posts.sort_by(|a, b| {
            let rank = |p: &Entry| if popular { p.likes + p.reply_count } else { 0 };
            rank(b)
                .cmp(&rank(a))
                .then_with(|| b.posted_at.cmp(&a.posted_at))
        });
        Timeline {
            sequence: self.revision,
            popular,
            outcome: self.outcome.clone(),
            subject: self.subject.clone(),
            posts,
            comments: self.comments.clone(),
            works: works
                .into_iter()
                .map(|w| Suggestion {
                    sku: w.sku,
                    title: w.title,
                    unit_krw: w.unit_krw,
                })
                .collect(),
        }
    }
}
impl State {
    fn feed(&self) -> Result<&Packet, Rejection> {
        self.feed.as_ref().ok_or(Rejection::NotAllowed)
    }
    fn status(&self) -> Result<Request, Rejection> {
        Ok(Request::Status {
            reference: self.feed()?.next_reference.clone(),
        })
    }
    fn matches(&self, p: &Packet, recovering: bool) -> bool {
        if !p.consistent() {
            return false;
        }
        let Some(expected) = &self.pending else {
            return p.reference == "read"
                && p.outcome == "read"
                && p.subject == "none"
                && self
                    .feed
                    .as_ref()
                    .is_none_or(|old| p.revision >= old.revision);
        };
        let Some(old) = &self.feed else { return false };
        if p.reference != old.next_reference || p.revision <= old.revision {
            return false;
        }
        // A later status response carries the current feed. The post can have
        // moved out of the visible window or been deleted since the commit.
        match expected {
            Intent::Publish { body, sku } => {
                p.outcome == "publish"
                    && p.subject != "none"
                    && old.entry(&p.subject).is_none()
                    && p.entry(&p.subject).map_or(recovering, |post| {
                        post.mine && post.body == *body && post.sku == *sku
                    })
            }
            Intent::Like(id, liked) => {
                p.outcome == "like"
                    && p.subject == *id
                    && (recovering || p.entry(id).is_some_and(|post| post.liked == *liked))
            }
            Intent::Comment(id, body) => {
                p.outcome == "comment"
                    && p.subject == *id
                    && (recovering
                        || p.comments.iter().any(|c| {
                            c.post_id == *id
                                && c.body == *body
                                && !old.comments.iter().any(|o| o.comment_id == c.comment_id)
                        }))
            }
            Intent::Delete(id) => {
                p.outcome == "delete" && p.subject == *id && p.entry(id).is_none()
            }
        }
    }
}
impl Handler for State {
    fn allows(&self, action: Action) -> bool {
        match action {
            Action::SocialLike | Action::SocialComment => {
                self.feed.as_ref().is_some_and(|p| !p.posts.is_empty())
            }
            Action::SocialDelete => self
                .feed
                .as_ref()
                .is_some_and(|p| p.posts.iter().any(|e| e.mine)),
            _ => true,
        }
    }
    fn dispatch(&mut self, _: Context, command: Command) -> Decision {
        match command {
            Command::Read {} => return Ok(Request::Read {}.send(Phase::SocialLoading)),
            Command::Sort { popular } => {
                self.popular = popular;
                return Ok(Change::to(Phase::SocialReady));
            }
            Command::Status {} => return Ok(self.status()?.send(Phase::SocialUnknown)),
            _ => (),
        }
        let feed = self.feed()?;
        let reference = feed.next_reference.clone();
        let (intent, request) = match command {
            Command::Publish { body, sku } => {
                if !feed.known(&sku) {
                    return Err(Rejection::InvalidInput);
                }
                let body = clean(body)?;
                (
                    Intent::Publish {
                        body: body.clone(),
                        sku: sku.clone(),
                    },
                    Request::Publish {
                        reference,
                        body,
                        sku,
                    },
                )
            }
            Command::Like { post_id } => {
                let liked = !feed.entry(&post_id).ok_or(Rejection::NotAllowed)?.liked;
                (
                    Intent::Like(post_id.clone(), liked),
                    Request::Like {
                        reference,
                        post_id,
                        liked,
                    },
                )
            }
            Command::Comment { post_id, body } if feed.entry(&post_id).is_some() => {
                let body = clean(body)?;
                (
                    Intent::Comment(post_id.clone(), body.clone()),
                    Request::Comment {
                        reference,
                        post_id,
                        body,
                    },
                )
            }
            Command::Delete { post_id } if feed.entry(&post_id).is_some_and(|p| p.mine) => (
                Intent::Delete(post_id.clone()),
                Request::Delete { reference, post_id },
            ),
            _ => return Err(Rejection::NotAllowed),
        };
        self.pending = Some(intent);
        Ok(request.send(Phase::SocialSaving))
    }

    fn settle(&mut self, ctx: Context, _: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let code = match reply {
            Ok(
                Reply::Read(p)
                | Reply::Publish(p)
                | Reply::Like(p)
                | Reply::Comment(p)
                | Reply::Delete(p)
                | Reply::Status(p),
            ) if self.matches(&p, ctx.phase == Phase::SocialUnknown) => {
                self.pending = None;
                self.feed = Some(p);
                return Ok(Change::to(Phase::SocialReady));
            }
            Err(code) => code,
            _ => Problem::InvalidResponse,
        };
        if matches!(
            code,
            Problem::Transport
                | Problem::InvalidResponse
                | Problem::Unavailable
                | Problem::RateLimited
        ) {
            if ctx.phase == Phase::SocialSaving {
                return Ok(self
                    .status()?
                    .send(Phase::SocialUnknown)
                    .after(150)
                    .error(code));
            }
            if ctx.phase == Phase::SocialUnknown {
                return Ok(Change::to(Phase::SocialUnknown).error(code));
            }
        }
        self.pending = None;
        if code == Problem::Forbidden {
            self.feed = None
        }
        Ok(Change::to(Phase::SocialStale).error(code))
    }
    fn view(&self, _: Context) -> Output {
        Output {
            timeline: self.feed.as_ref().map(|p| p.timeline(self.popular)),
        }
    }
}
