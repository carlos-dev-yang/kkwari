//! Decode an already strict JSON tree. Only objects can represent records.
//! The default Serde representation of a struct can also accept a sequence.
//! Consuming the map once makes unknown keys and explicit nulls observable.
use crate::{Action, Event, Problem, Profile, Scope, Stamp};
use serde_json::{Map, Value};

pub(crate) trait Wire: Sized {
    fn read(value: Value) -> Option<Self>;
}

pub(crate) struct Record(Map<String, Value>);
impl Record {
    pub fn new(value: Value) -> Option<Self> {
        match value {
            Value::Object(fields) => Some(Self(fields)),
            _ => None,
        }
    }
    pub fn take<T: Wire>(&mut self, key: &str) -> Option<T> {
        T::read(self.0.remove(key)?)
    }
    pub fn optional<T: Wire>(&mut self, key: &str) -> Option<Option<T>> {
        Some(match self.0.remove(key) {
            Some(value) => Some(T::read(value)?),
            None => None,
        })
    }
    pub fn finish<T>(self, item: T) -> Option<T> {
        self.0.is_empty().then_some(item)
    }
}

impl Wire for String {
    fn read(value: Value) -> Option<Self> {
        match value {
            Value::String(s) => Some(s),
            _ => None,
        }
    }
}
impl Wire for bool {
    fn read(value: Value) -> Option<Self> {
        value.as_bool()
    }
}
impl Wire for u64 {
    fn read(value: Value) -> Option<Self> {
        value.as_u64().filter(|n| *n <= crate::strict::SAFE)
    }
}
impl Wire for u32 {
    fn read(value: Value) -> Option<Self> {
        value.as_u64()?.try_into().ok()
    }
}
impl<T: Wire> Wire for Vec<T> {
    fn read(value: Value) -> Option<Self> {
        match value {
            Value::Array(items) if items.len() <= 256 => items.into_iter().map(T::read).collect(),
            _ => None,
        }
    }
}

// Parse a unit variant from a string only. Going through the generic JSON
// deserializer here also links its object and sequence machinery into Wasm.
macro_rules! keyword {
    ($($t:ty),+) => {
        $(impl Wire for $t {
            fn read(value: Value) -> Option<Self> {
                use serde::de::value::{Error, StrDeserializer};
                let text = StrDeserializer::<Error>::new(value.as_str()?);
                serde::Deserialize::deserialize(text).ok()
            }
        })*
    };
}
keyword!(Scope, Action, Problem);

impl Wire for u16 {
    fn read(value: Value) -> Option<Self> {
        value.as_u64()?.try_into().ok()
    }
}

impl Wire for Profile {
    fn read(value: Value) -> Option<Self> {
        let mut row = Record::new(value)?;
        let profile = Self {
            protocol: row.take("protocol")?,
            schema: row.take("schema")?,
            api: row.take("api")?,
            state: row.take("state")?,
            writes: row.take("writes")?,
        };
        row.finish(profile)
    }
}

impl Wire for Stamp {
    fn read(value: Value) -> Option<Self> {
        let mut row = Record::new(value)?;
        let stamp = Self {
            contract: row.take("contract")?,
            generation: row.take("generation")?,
            revision: row.take("revision")?,
        };
        row.finish(stamp)
    }
}

fn event(value: Value) -> Option<Event> {
    let mut row = Record::new(value)?;
    let event = match row.take::<String>("type")?.as_str() {
        "open" => Event::Open {
            generation: row.take("generation")?,
            scope: row.take("scope")?,
            profile: row.take("profile")?,
            wire_id: row.optional("wireId")?,
        },
        "bind" => Event::Bind {
            generation: row.take("generation")?,
            scope: row.take("scope")?,
            profile: row.take("profile")?,
            wire_id: row.take("wireId")?,
            module: row.take("module")?,
            grants: row.take("grants")?,
            lang: row.take("lang")?,
        },
        "invalidate" => Event::Invalidate {
            stamp: row.take("stamp")?,
            source: row.take("source")?,
            revision: row.take("revision")?,
        },
        "dispatch" => Event::Dispatch {
            stamp: row.take("stamp")?,
            action: row.take("action")?,
            input: row.0.remove("input")?,
        },
        "settle" => Event::Settle {
            stamp: row.take("stamp")?,
            ticket: row.take("ticket")?,
            // Malformed service observations are events, too. The feature
            // receives INVALID_RESPONSE and can resolve uncertain writes.
            response: row.0.remove("response")?,
        },
        "close" => Event::Close,
        _ => return None,
    };
    row.finish(event)
}
impl TryFrom<Value> for Event {
    type Error = &'static str;
    fn try_from(value: Value) -> Result<Self, Self::Error> {
        event(value).ok_or("invalid event")
    }
}

// Decode the envelope once for all commands. Each generated reply then
// consumes just its own typed payload.
#[allow(dead_code)] // A focused local workflow has no service calls.
pub(crate) fn payload(value: Value, api: u16) -> Result<Value, Problem> {
    let error = Problem::InvalidResponse;
    let mut row = Record::new(value).ok_or(error)?;
    match row.take::<String>("kind").as_deref() {
        Some("fact") if row.take::<u32>("api") == Some(api.into()) => {
            let data = row.0.remove("data").ok_or(error)?;
            row.finish(data).ok_or(error)
        }
        Some("failure") => {
            let code = row.take::<Problem>("code").ok_or(error)?;
            Err(row.finish(code).unwrap_or(error))
        }
        _ => Err(error),
    }
}

#[inline(never)]
pub(crate) fn put(fields: &mut Map<String, Value>, key: &str, value: Value) {
    fields.insert(key.to_owned(), value);
}
