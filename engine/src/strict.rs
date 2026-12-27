//! Parse at the byte boundary. JSON objects are initially a sequence, not
//! a map: a duplicate (including an escaped spelling) must be observable.
//! Numeric fields in protocol 1 are integers in the interoperable JSON range.
use serde::de::{Deserializer, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::fmt;

pub const SAFE: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Diagnostic {
    pub code: &'static str,
    pub path: String,
    pub expected: String,
    pub actual: &'static str,
}
impl Diagnostic {
    pub fn new(
        code: &'static str,
        path: &str,
        expected: impl Into<String>,
        actual: &'static str,
    ) -> Self {
        Self {
            code,
            path: path.to_owned(),
            expected: expected.into(),
            actual,
        }
    }
}
pub type Checked<T> = Result<T, Diagnostic>;

pub fn kind(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "integer",
        Value::String(_) => "string",
        Value::Object(_) => "object",
        Value::Array(_) => "array",
    }
}

pub fn field(path: &str, key: &str) -> String {
    let safe = if !key.is_empty()
        && key.len() <= 64
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        key
    } else {
        "<field>"
    };
    format!("{path}.{safe}")
}
enum Raw {
    Atom(Value),
    Array(Vec<Raw>),
    Object(Vec<(String, Raw)>),
    NonInteger,
}

impl<'de> Deserialize<'de> for Raw {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Tree;
        impl<'de> Visitor<'de> for Tree {
            type Value = Raw;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("JSON")
            }
            fn visit_unit<E>(self) -> Result<Raw, E> {
                Ok(Raw::Atom(Value::Null))
            }
            fn visit_bool<E>(self, v: bool) -> Result<Raw, E> {
                Ok(Raw::Atom(Value::Bool(v)))
            }
            fn visit_i64<E>(self, v: i64) -> Result<Raw, E> {
                Ok(Raw::Atom(json!(v)))
            }
            fn visit_u64<E>(self, v: u64) -> Result<Raw, E> {
                Ok(Raw::Atom(json!(v)))
            }
            fn visit_f64<E>(self, _: f64) -> Result<Raw, E> {
                Ok(Raw::NonInteger)
            }
            fn visit_str<E>(self, v: &str) -> Result<Raw, E> {
                Ok(Raw::Atom(Value::String(v.to_owned())))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut access: A) -> Result<Raw, A::Error> {
                let mut out = vec![];
                while let Some(value) = access.next_element()? {
                    out.push(value);
                }
                Ok(Raw::Array(out))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut access: A) -> Result<Raw, A::Error> {
                let mut out = vec![];
                while let Some(pair) = access.next_entry()? {
                    out.push(pair);
                }
                Ok(Raw::Object(out))
            }
        }
        d.deserialize_any(Tree)
    }
}

impl Raw {
    fn finish(self, path: &str, depth: u8) -> Checked<Value> {
        if depth > 32 {
            return Err(Diagnostic::new("LIMIT", path, "nesting <= 32", "object"));
        }
        match self {
            Self::NonInteger => Err(Diagnostic::new("INVALID_TYPE", path, "integer", "number")),
            Self::Atom(Value::Number(n)) if n.as_i64().is_none_or(|v| v.unsigned_abs() > SAFE) => {
                Err(Diagnostic::new(
                    "OUT_OF_RANGE",
                    path,
                    "safe integer",
                    "integer",
                ))
            }
            Self::Atom(x) => Ok(x),
            Self::Array(xs) => xs
                .into_iter()
                .enumerate()
                .map(|(i, x)| x.finish(&format!("{path}[{i}]"), depth + 1))
                .collect(),
            Self::Object(entries) => {
                let mut map = Map::new();
                for (key, raw) in entries {
                    let at = field(path, &key);
                    if map.contains_key(&key) {
                        return Err(Diagnostic::new(
                            "DUPLICATE_KEY",
                            &at,
                            "unique field",
                            "duplicate",
                        ));
                    }
                    map.insert(key, raw.finish(&at, depth + 1)?);
                }
                Ok(Value::Object(map))
            }
        }
    }
}

pub fn parse(raw: &[u8]) -> Checked<Value> {
    if raw.len() > 524_288 {
        return Err(Diagnostic::new(
            "LIMIT",
            "$",
            "<= 524288 bytes",
            "too large",
        ));
    }
    let parsed: Raw = serde_json::from_slice(raw)
        .map_err(|_| Diagnostic::new("INVALID_JSON", "$", "UTF-8 JSON", "invalid"))?;
    parsed.finish("$", 0)
}
