//! The versioned protocol. Feature types and command rules are built from
//! the same local contract as the CLI and the scenario validator.
pub use crate::wire::{ACTIVE, ACTIVE_ID, Profile, READ_ONLY, READ_ONLY_ID};
use crate::{Action, Module, Phase};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const WIRE_ID: &str = env!("KKWARI_WIRE");

pub const RELEASE: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Public,
    Propose,
    Review,
}

impl Profile {
    pub fn contract(self) -> Option<&'static str> {
        match self {
            ACTIVE => Some(ACTIVE_ID),
            READ_ONLY => Some(READ_ONLY_ID),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    Read,
    Write,
    Local,
}

pub fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

#[derive(Clone, Copy)]
pub enum Scalar {
    UInt(u64, u64),
    Id,
    Boolean,
    Text(usize),
    Choice(&'static [&'static str]),
}

impl Scalar {
    pub(crate) fn accepts(self, value: &Value) -> bool {
        match self {
            Self::UInt(a, b) => value.as_u64().is_some_and(|n| (a..=b).contains(&n)),
            Self::Id => value.as_str().is_some_and(valid_id),
            Self::Choice(values) => value.as_str().is_some_and(|s| values.contains(&s)),
            Self::Boolean => value.is_boolean(),
            Self::Text(max) => value
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.chars().count() <= max),
        }
    }
}

pub struct Field {
    pub name: &'static str,
    pub kind: Scalar,
    pub optional: bool,
}

pub struct Rule {
    pub owner: Module,
    pub grant: &'static str,
    pub access: Access,
    pub query: Option<&'static str>,
    pub scopes: &'static [Scope],
    pub phases: &'static [Phase],
    pub fields: &'static [Field],
    pub request: Option<&'static [Field]>,
    pub recover: Option<Action>,
    pub before: Option<Action>,
}

impl Rule {
    pub fn permits(&self, scope: Scope, profile: Profile) -> bool {
        self.scopes.contains(&scope) && (profile.writes || self.access != Access::Write)
    }
    pub fn accepts(&self, input: &Value) -> bool {
        matches_fields(self.fields, input)
    }
}

pub fn matches_fields(fields: &[Field], value: &Value) -> bool {
    value.as_object().is_some_and(|m| {
        m.keys().all(|name| fields.iter().any(|f| f.name == name))
            && fields.iter().all(|f| match m.get(f.name) {
                Some(v) => f.kind.accepts(v),
                None => f.optional,
            })
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Effect {
    pub ticket: u32,
    pub after_ms: u32,
    pub action: Action,
    pub input: Value,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Problem {
    Transport,
    Forbidden,
    Incompatible,
    InvalidInput,
    NotFound,
    Unavailable,
    StaleResource,
    MismatchedInput,
    InvalidResponse,
    RateLimited,
}

impl Problem {
    /// For a write with a server-issued reference, only a direct business
    /// rejection or loss of authority ends the attempt without a lookup.
    pub fn write_uncertain(self) -> bool {
        !matches!(
            self,
            Self::Forbidden
                | Self::InvalidInput
                | Self::MismatchedInput
                | Self::NotFound
                | Self::StaleResource
        )
    }

    /// Use when the service reserves STALE_RESOURCE on a receipt lookup for
    /// an irrevocably closed reference. A failed lookup (including NOT_FOUND)
    /// can overtake the write. Revocation ends access, never confirms a write.
    pub fn receipt_pending(self) -> bool {
        !matches!(self, Self::Forbidden | Self::StaleResource)
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn describe() -> Value {
    use serde_json::json;
    let mut catalog: Value =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/catalog.json")))
            .expect("generated contract");
    catalog["engineVersion"] = json!(RELEASE);
    let mut output = json!({
        "type":"object","additionalProperties":false,"required":["phase","actions"],
        "properties":{
            "phase":{"type":"string","enum":catalog["phases"]},
            "actions":{"type":"array","items":{"type":"string","enum":catalog["commands"].as_array().unwrap().iter().map(|c|&c["action"]).collect::<Vec<_>>()}, "uniqueItems":true},
            "code":{"type":"string","minLength":1,"maxLength":80}
        }
    });
    for item in catalog["modules"].as_object().unwrap().values() {
        output["properties"]
            .as_object_mut()
            .unwrap()
            .extend(item["output"]["properties"].as_object().unwrap().clone());
    }
    catalog["outputSchema"] = output;
    catalog
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_lookup_must_not_be_confused_with_a_rejected_write() {
        use Problem::*;
        for code in [
            Transport,
            InvalidResponse,
            Unavailable,
            Incompatible,
            RateLimited,
        ] {
            assert!(code.write_uncertain());
            assert!(code.receipt_pending());
        }
        for code in [NotFound, MismatchedInput, InvalidInput] {
            assert!(!code.write_uncertain());
            assert!(code.receipt_pending());
        }
        for code in [StaleResource, Forbidden] {
            assert!(!code.write_uncertain());
            assert!(!code.receipt_pending());
        }
    }

    #[test]
    fn catalogue_has_no_unrecoverable_writes_or_implicit_grants() {
        for &a in crate::COMMANDS {
            let rule = a.rule();
            if rule.access == Access::Write {
                let read = rule.recover.expect("all writes require a lookup").rule();
                assert_eq!(read.owner, rule.owner);
                assert_eq!(read.access, Access::Read);
                assert!(rule.scopes.iter().all(|s| read.scopes.contains(s)));
                assert!(!rule.scopes.contains(&Scope::Public));
            }
            for field in rule.fields {
                assert!(
                    !["role", "proposalId", "operationId", "approved", "revision"]
                        .contains(&field.name)
                );
            }
        }
    }
}
