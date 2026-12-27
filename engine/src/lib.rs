//! Each Engine is one deterministic subscription. Adapters own the clock,
//! credentials, network, scheduling and presentation. An invalid command,
//! transition or projection is rejected before any state or effect escapes.
mod boundary;
mod codec;
mod contract;
#[cfg(any(not(target_arch = "wasm32"), feature = "lab"))]
pub mod guard;
#[cfg(all(target_arch = "wasm32", not(feature = "lab")))]
mod query;
mod stream;
pub mod strict;
mod view;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod workflow;

pub use contract::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
pub use workflow::*;

pub const MAX_FRAME: usize = 128 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Stamp {
    pub contract: String,
    pub generation: String,
    pub revision: u32,
}

#[derive(Debug, Deserialize)]
#[serde(try_from = "Value")]
pub enum Event {
    Open {
        generation: String,
        scope: Scope,
        profile: Profile,
        wire_id: Option<String>,
    },
    Bind {
        generation: String,
        scope: Scope,
        profile: Profile,
        wire_id: String,
        module: String,
        grants: Vec<String>,
        lang: String,
    },
    Invalidate {
        stamp: Stamp,
        source: String,
        revision: u32,
    },
    Dispatch {
        stamp: Stamp,
        action: Action,
        input: Value,
    },
    Settle {
        stamp: Stamp,
        ticket: u32,
        response: Value,
    },
    Close,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub stamp: Stamp,
    pub phase: Phase,
    pub actions: Vec<Action>,

    #[serde(flatten)]
    pub data: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_guidance: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<Problem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Frame {
    pub view: Snapshot,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect: Option<Effect>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Rejection {
    InvalidInput,
    Incompatible,
    StaleView,
    StaleReply,
    NotAllowed,
    Busy,
    NotOpen,
    InvalidTransition,
    InvalidEffect,
    InvalidOutput,
}

#[derive(Debug, Clone)]
struct Session {
    binding: Option<view::Binding>,
    scope: Scope,
    profile: Profile,
    stamp: Stamp,
    phase: Phase,
    state: Store,
    pending: Option<Effect>,
    origin: Option<Action>,
    wrote: bool,
    prefetched: bool,
    code: Option<Problem>,
}

impl Session {
    fn start(
        binding: Option<view::Binding>,
        scope: Scope,
        profile: Profile,
        generation: String,
    ) -> Result<Self, Rejection> {
        let contract = profile
            .contract()
            .ok_or(Rejection::Incompatible)?
            .to_owned();
        Ok(Self {
            binding,
            scope,
            profile,
            stamp: Stamp {
                contract,
                generation,
                revision: 0,
            },
            phase: Phase::Blank,
            state: Store::Vacant,
            pending: None,
            origin: None,
            wrote: false,
            prefetched: false,
            code: None,
        })
    }

    fn context(&self) -> Context {
        Context {
            scope: self.scope,
            profile: self.profile,
            phase: self.phase,
        }
    }
    fn allowed(&self, action: Action) -> bool {
        let rule = action.rule();
        self.pending.is_none()
            && self
                .binding
                .as_ref()
                .is_none_or(|b| self.code != Some(Problem::Forbidden) && b.permits(rule))
            && rule.permits(self.scope, self.profile)
            && rule.phases.contains(&self.phase)
            && self.state.permits(action)
    }
    fn frame(&self) -> Result<Frame, Rejection> {
        self.project(None)
    }
    fn project(&self, query: Option<&str>) -> Result<Frame, Rejection> {
        let (data, user_guidance) = self.state.project(self.context())?;
        if let Some(key) = query
            && self.code.is_none()
            && !data
                .as_object()
                .is_some_and(|v| v.len() == 1 && v.contains_key(key))
        {
            return Err(Rejection::InvalidOutput);
        }
        let data = if let Some(binding) = &self.binding {
            binding.project(
                &data,
                self.pending.is_some(),
                self.code == Some(Problem::Forbidden),
            )?
        } else {
            data
        };
        Ok(Frame {
            view: Snapshot {
                stamp: self.stamp.clone(),
                phase: self.phase,
                code: self.code,
                user_guidance,
                data,
                actions: self
                    .binding
                    .as_ref()
                    .map_or(COMMANDS, view::Binding::commands)
                    .iter()
                    .copied()
                    .filter(|a| self.allowed(*a))
                    .collect(),
            },
            effect: self.pending.clone(),
        })
    }

    fn guard(&self, stamp: &Stamp) -> Result<(), Rejection> {
        if stamp.contract != self.stamp.contract {
            return Err(Rejection::Incompatible);
        }
        if stamp != &self.stamp {
            return Err(Rejection::StaleView);
        }
        Ok(())
    }

    fn dispatch(&mut self, action: Action, input: Value) -> Result<(), Rejection> {
        if self.pending.is_some() {
            return Err(Rejection::Busy);
        }
        if !self.allowed(action) {
            return Err(Rejection::NotAllowed);
        }
        if !action.rule().accepts(&input) {
            return Err(Rejection::InvalidInput);
        }

        self.origin = Some(action);
        self.wrote = false;
        self.prefetched = false;
        let next = self.state.dispatch(self.context(), action, &input)?;
        self.commit(next)
    }

    fn settle(&mut self, ticket: u32, response: Value) -> Result<(), Rejection> {
        let effect = self
            .pending
            .take()
            .filter(|e| e.ticket == ticket)
            .ok_or(Rejection::StaleReply)?;
        let next = self.state.settle(self.context(), &effect, response)?;
        self.commit(next)
    }

    // An invalidation never causes a request. Only the owning feature knows
    // whether this is an open draft, a historical receipt or an unresolved write.
    fn expire(&mut self) -> Result<bool, Rejection> {
        let Some(binding) = &self.binding else {
            return Ok(false);
        };
        if self.pending.is_some() || binding.revision == 0 || self.code == Some(Problem::Forbidden)
        {
            return Ok(false);
        }
        let Some(change) = self.state.expire(self.context(), binding.revision) else {
            return Ok(false);
        };
        if change.request.is_some() {
            return Err(Rejection::InvalidEffect);
        }
        self.commit(change)?;
        Ok(true)
    }

    fn commit(&mut self, next: Change) -> Result<(), Rejection> {
        if !self.state.edge(self.phase, next.phase) {
            return Err(Rejection::InvalidTransition);
        }
        self.phase = next.phase;
        self.code = next.code;
        if next.code == Some(Problem::Incompatible) {
            self.profile.writes = false;
        }
        if let Some((action, input, after_ms)) = next.request {
            let origin = self.origin.ok_or(Rejection::InvalidEffect)?;
            let rule = action.rule();
            let allowed = rule.owner == origin.rule().owner
                && self.binding.as_ref().is_none_or(|b| b.permits(rule))
                && rule.permits(self.scope, self.profile)
                && rule.request.is_some_and(|f| matches_fields(f, &input))
                && after_ms <= 60_000
                && match (origin.rule().access, rule.access) {
                    (Access::Local, _) | (_, Access::Local) => false,
                    (Access::Write, Access::Write) => {
                        !self.wrote && action == origin && after_ms == 0
                    }
                    (_, Access::Read) if self.wrote => origin.rule().recover == Some(action),
                    (Access::Write, Access::Read) => {
                        !self.prefetched && origin.rule().before == Some(action)
                    }
                    (Access::Read, Access::Read) => origin == action,
                    _ => false,
                };
            if !allowed {
                return Err(Rejection::InvalidEffect);
            }
            self.wrote |= rule.access == Access::Write;
            self.prefetched |= rule.access == Access::Read;
            self.pending = Some(Effect {
                ticket: self
                    .stamp
                    .revision
                    .checked_add(1)
                    .ok_or(Rejection::Incompatible)?,
                action,
                input,
                after_ms,
            })
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Default)]
pub struct Engine(Option<Session>);

impl Engine {
    pub fn is_open(&self) -> bool {
        self.0.is_some()
    }
    pub fn view(&self) -> Option<Snapshot> {
        self.0.as_ref().and_then(|s| s.frame().ok().map(|f| f.view))
    }

    /// Invalid commands leave the previous state, including outstanding work,
    /// intact. No clock reads, retry loops or hidden writes.
    pub fn step(&mut self, event: Event) -> Result<Option<Frame>, Rejection> {
        // Both transports share the transition kernel. "open" remains the
        // original trusted test/debug interface. A bound session can never
        // drop its binding, reselect its grants, or enter a different module.
        let (event, binding) = match event {
            Event::Bind {
                generation,
                scope,
                profile,
                wire_id,
                module,
                grants,
                lang,
            } => (
                Event::Open {
                    generation,
                    scope,
                    profile,
                    wire_id: Some(wire_id),
                },
                Some(view::Binding::new(&module, scope, grants, &lang)?),
            ),
            event => (event, None),
        };
        let mut next = match event {
            Event::Bind { .. } => return Err(Rejection::InvalidInput),
            Event::Open {
                generation,
                scope,
                profile,
                wire_id,
            } => {
                if wire_id.as_deref().is_some_and(|id| id != WIRE_ID) {
                    return Err(Rejection::Incompatible);
                }
                if !valid_id(&generation) {
                    return Err(Rejection::InvalidInput);
                }
                if self.0.is_some() {
                    return Err(Rejection::Busy);
                }
                Session::start(binding, scope, profile, generation)?
            }
            Event::Close => {
                self.0 = None;
                return Ok(None);
            }
            Event::Invalidate {
                stamp,
                source,
                revision,
            } => {
                let mut s = self.0.clone().ok_or(Rejection::NotOpen)?;
                s.guard(&stamp)?;
                if s.pending.is_some() {
                    return Err(Rejection::Busy);
                }
                s.binding
                    .as_mut()
                    .ok_or(Rejection::NotAllowed)?
                    .observe(&source, revision)?;
                if !s.expire()? {
                    let unchanged = s.frame()?;
                    self.0 = Some(s);
                    return Ok(Some(unchanged));
                }
                s
            }
            Event::Dispatch {
                stamp,
                action,
                input,
            } => {
                let mut s = self.0.clone().ok_or(Rejection::NotOpen)?;
                s.guard(&stamp)?;
                s.dispatch(action, input)?;
                s
            }
            Event::Settle {
                stamp,
                ticket,
                response,
            } => {
                let mut s = self.0.clone().ok_or(Rejection::NotOpen)?;
                s.guard(&stamp)?;
                s.settle(ticket, response)?;
                s.expire()?;
                s
            }
        };
        next.stamp.revision = next
            .stamp
            .revision
            .checked_add(1)
            .ok_or(Rejection::Incompatible)?;
        let frame = next.frame()?;
        if next.binding.is_some() && next.phase == Phase::Blank && frame.view.actions.is_empty() {
            return Err(Rejection::NotAllowed);
        }
        self.0 = Some(next);
        Ok(Some(frame))
    }

    pub fn exchange(&mut self, bytes: &[u8]) -> Vec<u8> {
        #[derive(Serialize)]
        #[serde(untagged)]
        enum Answer {
            Success { frame: Box<Option<Frame>> },
            Failure { error: Rejection },
        }
        let event = if bytes.len() <= MAX_FRAME {
            strict::parse(bytes)
                .ok()
                .and_then(|v| Event::try_from(v).ok())
        } else {
            None
        };
        let result = event
            .ok_or(Rejection::InvalidInput)
            .and_then(|e| self.step(e));
        let answer = match result {
            Ok(frame) => Answer::Success {
                frame: Box::new(frame),
            },
            Err(error) => Answer::Failure { error },
        };
        serde_json::to_vec(&answer).expect("only JSON fields")
    }
}
