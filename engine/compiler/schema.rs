//! The authoring format is intentionally closed. A new data type has to
//! declare its JSON schema and Rust representation before it can be used.
use crate::strict::SAFE;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub type Result<T> = std::result::Result<T, String>;
pub type Fields = BTreeMap<String, Type>;

#[derive(Deserialize, Clone)]
#[serde(untagged)]
pub enum Type {
    Range([u64; 2]),
    Named(String),
    List(List),
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct List {
    pub items: String,
    pub max: u16,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Command {
    pub id: String,
    pub action: String,
    pub grant: Option<String>,
    pub description: String,
    pub scopes: Vec<String>,
    pub access: String,
    pub query: Option<String>,
    pub from: Vec<String>,
    pub input: Fields,
    pub request: Option<Fields>,
    pub reply: Option<String>,
    pub recover: Option<String>,
    pub before: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields, default)]
pub struct Fixture {
    pub initial: Fields,
    pub stats: Fields,
    pub clock: bool,
    pub compete: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spec {
    pub version: u16,
    // Only pure rule exports are linked, never another workflow's mutable state.
    #[serde(default)]
    pub imports: Vec<String>,
    pub edges: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub types: BTreeMap<String, Fields>,
    #[serde(default)]
    pub enums: BTreeMap<String, Vec<String>>,
    pub output: Fields,
    pub view: super::view::View,
    pub required: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub internal: Fields,
    #[serde(default)]
    pub review: Fields,
    #[serde(default)]
    pub fixture: Fixture,
    pub commands: Vec<Command>,
}

pub fn name(s: &str, upper: bool) -> bool {
    !s.is_empty()
        && s.len() <= 48
        && s.bytes().all(|b| b.is_ascii_alphanumeric())
        && if upper {
            s.as_bytes()[0].is_ascii_uppercase()
        } else {
            s.as_bytes()[0].is_ascii_lowercase()
        }
        && !include_str!("keywords.txt")
            .split_ascii_whitespace()
            .any(|token| token == s)
}

fn unique(xs: &[String]) -> bool {
    xs.iter().collect::<BTreeSet<_>>().len() == xs.len()
}

pub(crate) const PRIVATE: &[&str] = &[
    "role",
    "scope",
    "stamp",
    "profile",
    "writes",
    "generation",
    "ticket",
    "revision",
    "operation",
    "operationId",
    "draftId",
    "proposalId",
    "approved",
    "owner",
    "principal",
    "userId",
    "requestId",
    "token",
    "authorization",
    "password",
    "secret",
    "credential",
    "sessionId",
];
const ENVELOPE: &[&str] = &[
    "phase",
    "code",
    "actions",
    "stamp",
    "userGuidance",
    "effect",
    "effects",
    "phases",
    "inputs",
    "requests",
    "reject",
    "checks",
    "forbid",
    "actionHistory",
    "frames",
];

pub fn key(s: &str) -> &str {
    s.strip_suffix('?').unwrap_or(s)
}

impl Spec {
    pub fn schema(&self, ty: &Type) -> Value {
        match ty {
            Type::Range([minimum, maximum]) => {
                json!({"type":"integer","minimum":minimum,"maximum":maximum})
            }
            Type::Named(t) if t == "id" => {
                json!({"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"})
            }
            Type::Named(t) if t == "bool" => json!({"type":"boolean"}),
            Type::Named(t) if t.starts_with("text:") => {
                json!({"type":"string","minLength":1,"maxLength":t[5..].parse::<u64>().unwrap()})
            }
            Type::Named(t) if self.enums.contains_key(t) => {
                json!({"type":"string","enum":self.enums[t]})
            }
            Type::Named(t) => self.object(&self.types[t], false),
            Type::List(list) => json!({
                "type":"array","minItems":0,"maxItems":list.max,
                "items":self.object(&self.types[&list.items], false)
            }),
        }
    }

    pub fn object(&self, fields: &Fields, optional: bool) -> Value {
        let mut properties = serde_json::Map::new();
        let mut required = vec![];
        for (name, ty) in fields {
            properties.insert(key(name).to_owned(), self.schema(ty));
            if !optional && !name.ends_with('?') {
                required.push(name)
            }
        }
        json!({"type":"object","additionalProperties":false,"properties":properties,"required":required})
    }

    fn fields(
        &self,
        fields: &Fields,
        path: &str,
        exposed: bool,
        optional: bool,
        models: bool,
    ) -> Result<()> {
        let mut seen = BTreeSet::new();
        for (s, ty) in fields {
            let k = key(s);
            let at = format!("{path}.{s}");
            if !name(k, false) || !seen.insert(k) || (!optional && k != s) {
                return Err(format!(
                    "INVALID_FIELD {at} expected a unique lowerCamelCase field"
                ));
            }
            if exposed && PRIVATE.iter().any(|p| k.eq_ignore_ascii_case(p)) {
                return Err(format!("PRIVATE_FIELD {at} host-only field"));
            }
            match ty {
                Type::Range([lo, hi]) if lo <= hi && *hi <= SAFE => (),
                Type::Named(t) if t == "bool" || t == "id" => (),
                // Commands can name a closed choice. Nested records and lists
                // remain output-only, and fixtures/requests keep their grammar.
                Type::Named(t) if exposed && self.enums.contains_key(t) => (),
                Type::Named(t)
                    if t.strip_prefix("text:")
                        .and_then(|s| s.parse::<usize>().ok())
                        .is_some_and(|m| (1..=4096).contains(&m)) => {}
                Type::Named(t)
                    if models && (self.enums.contains_key(t) || self.types.contains_key(t)) => {}
                Type::List(list) if models => {
                    if !(1..=256).contains(&list.max) || !self.types.contains_key(&list.items) {
                        return Err(format!(
                            "INVALID_LIST {at} expected a declared record in items and max in 1..256"
                        ));
                    }
                }
                _ => {
                    return Err(format!(
                        "INVALID_TYPE {at} expected id, bool, text:<max>, [min,max], an input enum or a declared result type"
                    ));
                }
            }
        }
        Ok(())
    }

    // Expand only checked, finite model graphs. The same traversal protects
    // metadata, fixtures and public projections, including list members.
    fn walk<'a>(
        &'a self,
        fields: &'a Fields,
        at: &str,
        public: bool,
        stack: &mut Vec<&'a str>,
        budget: &mut usize,
    ) -> Result<()> {
        *budget = budget
            .checked_sub(fields.len())
            .ok_or_else(|| format!("MODEL_LIMIT {at} expected <= 512 expanded fields"))?;
        for (name, ty) in fields {
            let path = format!("{at}.{name}");
            if public && PRIVATE.iter().any(|p| key(name).eq_ignore_ascii_case(p)) {
                return Err(format!("PRIVATE_FIELD {path} host-only field"));
            }
            let target = match ty {
                Type::Named(t) if self.types.contains_key(t) => t.as_str(),
                Type::List(list) => list.items.as_str(),
                _ => continue,
            };
            if stack.contains(&target) {
                return Err(format!("RECURSIVE_MODEL {path} cycle through {target}"));
            }
            if stack.len() >= 4 {
                return Err(format!("MODEL_LIMIT {path} expected <= 4 record levels"));
            }
            stack.push(target);
            self.walk(&self.types[target], &path, public, stack, budget)?;
            stack.pop();
        }
        Ok(())
    }

    pub fn validate(&self) -> Result<()> {
        if self.version == 0 || self.commands.is_empty() {
            return Err("MISSING_CONTRACT $.commands or $.version".into());
        }
        if !self.edges.contains_key("blank") {
            return Err("MISSING_PHASE $.edges.blank".into());
        }
        for (p, next) in &self.edges {
            if !name(p, false)
                || !unique(next)
                || next
                    .iter()
                    .any(|s| s == "blank" || !self.edges.contains_key(s))
            {
                return Err(format!(
                    "INVALID_EDGE $.edges.{p} expected unique declared destination phases"
                ));
            }
        }
        let mut reachable = BTreeSet::from(["blank"]);
        loop {
            let before = reachable.len();
            for (p, next) in &self.edges {
                if reachable.contains(p.as_str()) {
                    reachable.extend(next.iter().map(String::as_str));
                }
            }
            if before == reachable.len() {
                break;
            }
        }
        if let Some(p) = self.edges.keys().find(|p| !reachable.contains(p.as_str())) {
            return Err(format!("UNREACHABLE $.edges.{p}"));
        }
        for k in self.types.keys().chain(self.enums.keys()) {
            if matches!(
                k.as_str(),
                "Context"
                    | "State"
                    | "Command"
                    | "Request"
                    | "Reply"
                    | "Output"
                    | "Handler"
                    | "Action"
                    | "Phase"
                    | "Decision"
                    | "Problem"
                    | "Scope"
                    | "Effect"
                    | "Change"
                    | "Value"
                    | "Rejection"
                    | "Option"
                    | "Result"
                    | "String"
                    | "Vec"
                    | "Wire"
                    | "Record"
                    | "Response"
            ) {
                return Err(format!(
                    "RESERVED_MODEL $.{k} conflicts with a generated type"
                ));
            }
        }
        for (k, values) in &self.enums {
            if !name(k, true)
                || self.types.contains_key(k)
                || values.is_empty()
                || !unique(values)
                || values.iter().any(|v| !name(v, false))
            {
                return Err(format!("INVALID_ENUM $.enums.{k}"));
            }
        }
        for (k, model) in &self.types {
            if !name(k, true) || model.is_empty() {
                return Err(format!(
                    "INVALID_MODEL $.types.{k} expected a nonempty record"
                ));
            }
            self.fields(model, &format!("$.types.{k}"), false, true, true)?;
        }
        // Resolve references only after every declaration has been checked.
        for (k, model) in &self.types {
            self.walk(
                model,
                &format!("$.types.{k}"),
                false,
                &mut vec![k],
                &mut 512,
            )?;
        }
        for (k, fields) in [
            ("output", &self.output),
            ("internal", &self.internal),
            ("review", &self.review),
        ] {
            self.fields(fields, &format!("$.{k}"), false, false, true)?;
            self.walk(
                fields,
                &format!("$.{k}"),
                k == "output",
                &mut Vec::new(),
                &mut 512,
            )?;
            for name in fields.keys() {
                if ENVELOPE.contains(&name.as_str()) {
                    return Err(format!("RESERVED $.{k}.{name}"));
                }
            }
        }
        self.fields(
            &self.fixture.initial,
            "$.fixture.initial",
            false,
            false,
            false,
        )?;
        self.fields(&self.fixture.stats, "$.fixture.stats", false, false, false)?;
        if self.fixture.initial.contains_key("now")
            || self
                .fixture
                .stats
                .keys()
                .any(|k| ENVELOPE.contains(&k.as_str()))
        {
            return Err("RESERVED $.fixture".into());
        }
        for (phase, keys) in &self.required {
            if phase == "blank"
                || !self.edges.contains_key(phase)
                || keys.is_empty()
                || !unique(keys)
                || keys.iter().any(|k| !self.output.contains_key(k))
            {
                return Err(format!(
                    "INVALID_REQUIREMENT $.required.{phase} expected output fields for a declared phase"
                ));
            }
        }
        if !unique(&self.fixture.compete)
            || !self.fixture.compete.iter().all(|id| {
                self.commands
                    .iter()
                    .any(|c| c.id == *id && c.access == "write")
            })
        {
            return Err(
                "INVALID_FIXTURE $.fixture.compete expected unique write command IDs".into(),
            );
        }
        if self.fixture.clock && self.commands.iter().all(|c| c.access == "local") {
            return Err("INVALID_FIXTURE $.fixture.clock requires a service".into());
        }
        let mut ids = BTreeSet::new();
        let mut queries = BTreeSet::new();
        for (i, c) in self.commands.iter().enumerate() {
            let at = format!("$.commands[{i}]");
            if !name(&c.id, true) || !ids.insert(&c.id) {
                return Err(format!("INVALID_ID {at}.id"));
            }
            if c.action.split('.').count() != 2
                || !c.action.split('.').all(|p| name(p, false))
                || c.action.len() > 64
            {
                return Err(format!(
                    "INVALID_ACTION {at}.action expected namespace.command"
                ));
            }
            if c.description.trim().is_empty() || c.description.len() > 1024 {
                return Err(format!("INVALID_DESCRIPTION {at}.description"));
            }
            if c.scopes.is_empty()
                || !unique(&c.scopes)
                || !c
                    .scopes
                    .iter()
                    .all(|s| matches!(s.as_str(), "public" | "propose" | "review"))
            {
                return Err(format!("INVALID_SCOPES {at}.scopes"));
            }
            if c.from.is_empty()
                || !unique(&c.from)
                || !c
                    .from
                    .iter()
                    .all(|p| self.edges.get(p).is_some_and(|x| !x.is_empty()))
            {
                return Err(format!("INVALID_PHASE {at}.from"));
            }
            self.fields(&c.input, &format!("{at}.input"), true, false, false)?;
            // Access alone says nothing about publication. A query must
            // explicitly own one visible output in a terminal phase.
            if let Some(root) = &c.query {
                let mut phases = self.required.iter().filter(|(_, keys)| keys.contains(root));
                let terminal = phases
                    .next()
                    .is_some_and(|(phase, keys)| keys.len() == 1 && self.edges[phase].is_empty())
                    && phases.next().is_none();
                let visible = self.view.columns.iter().any(|col| {
                    col.path.split('.').next() == Some(root.as_str())
                        && (col.grant == "public" || Some(&col.grant) == c.grant.as_ref())
                });
                if c.access != "read"
                    || c.from != ["blank"]
                    || !queries.insert(root)
                    || !terminal
                    || !visible
                {
                    return Err(format!(
                        "INVALID_QUERY {at}.query expected a read from blank with a dedicated terminal output"
                    ));
                }
            }
            if c.reply.is_some() != c.request.is_some()
                || c.reply
                    .as_ref()
                    .is_some_and(|r| !self.types.contains_key(r))
            {
                return Err(format!(
                    "INVALID_REPLY {at}.reply expected a record from types for each API request"
                ));
            }
            if let Some(req) = &c.request {
                self.fields(req, &format!("{at}.request"), false, true, false)?;
            }
            if let Some(id) = &c.before
                && (c.access != "write"
                    || !self.commands.iter().any(|r| {
                        r.id == *id
                            && r.access == "read"
                            && r.query.is_none()
                            && c.scopes.iter().all(|s| r.scopes.contains(s))
                    }))
            {
                return Err(format!(
                    "INVALID_PREFETCH {at}.before expected a read with compatible scopes"
                ));
            }
            match c.access.as_str() {
                "local" if c.recover.is_none() && c.request.is_none() => (),
                "read" if c.recover.is_none() && c.request.is_some() => (),
                "write" if c.request.is_some() => {
                    if c.scopes.iter().any(|v| v == "public") {
                        return Err(format!("PUBLIC_WRITE {at}.scopes"));
                    }
                    if !self.commands.iter().any(|read| {
                        Some(&read.id) == c.recover.as_ref()
                            && read.access == "read"
                            && read.query.is_none()
                            && c.scopes.iter().all(|s| read.scopes.contains(s))
                    }) {
                        return Err(format!(
                            "UNSAFE_RECOVERY {at}.recover expected a read with compatible scopes"
                        ));
                    }
                }
                _ => {
                    return Err(format!(
                        "INVALID_ACCESS {at}.access local excludes request, read/write require request, write requires recover"
                    ));
                }
            }
        }
        if !self
            .commands
            .iter()
            .any(|c| c.from.iter().any(|p| p == "blank"))
        {
            return Err("NO_ENTRY $.commands".into());
        }
        Ok(())
    }
}
