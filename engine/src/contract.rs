//! The versioned protocol. Feature types and command rules are built from
//! the same local contract as the CLI, development guard and tool schemas.
use crate::{Action, Module, Phase};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const WIRE_ID: &str = env!("KKWARI_WIRE");

pub const RELEASE: &str = match option_env!("KKWARI_RELEASE") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Public,
    Propose,
    Review,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub protocol: u16,
    pub schema: u16,
    pub api: u16,
    pub state: u16,
    pub writes: bool,
}

pub const ACTIVE: Profile = Profile {
    protocol: 1,
    schema: 1,
    api: 1,
    state: 1,
    writes: true,
};
pub const READ_ONLY: Profile = Profile {
    writes: false,
    ..ACTIVE
};
pub const ACTIVE_ID: &str = "relay/1.1.1.1/rw";
pub const READ_ONLY_ID: &str = "relay/1.1.1.1/r";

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
impl Effect {
    pub fn is_write(&self) -> bool {
        self.action.rule().access == crate::contract::Access::Write
    }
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

#[cfg(any(not(target_arch = "wasm32"), feature = "lab"))]
pub fn describe() -> Value {
    use serde_json::json;
    let mut catalog: Value =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/catalog.json")))
            .expect("generated contract");
    catalog["engineVersion"] = json!(RELEASE);
    catalog["profiles"] = json!([
        {"id":ACTIVE_ID,"profile":ACTIVE},{"id":READ_ONLY_ID,"profile":READ_ONLY}
    ]);
    let mut output = json!({
        "type":"object","additionalProperties":false,"required":["phase","actions"],
        "properties":{
            "phase":{"type":"string","enum":catalog["phases"]},
            "actions":{"type":"array","items":{"type":"string","enum":catalog["commands"].as_array().unwrap().iter().map(|c|&c["action"]).collect::<Vec<_>>()}, "uniqueItems":true},
            "userGuidance":{"type":"string","minLength":1,"maxLength":80},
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
