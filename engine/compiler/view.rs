//! Compile a feature's UI boundary. Paths are resolved against typed session
//! outputs, never against the service reply or arbitrary renderer expressions.
use super::schema::{Result, Spec, name};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watch: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<Group>,
    pub grants: Vec<String>,
    pub columns: Vec<Column>,
    pub omit: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub path: String,
    pub ko: String,
    pub en: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Column {
    pub path: String,
    pub grant: String,
    pub unit: String,
    pub ko: String,
    pub en: String,
}

fn leaves(schema: &Value, at: &str, fields: &mut BTreeMap<String, Value>) {
    if let Some(children) = schema["properties"].as_object() {
        for (key, child) in children {
            let path = if at.is_empty() {
                key.clone()
            } else {
                format!("{at}.{key}")
            };
            leaves(child, &path, fields);
        }
    } else if schema["type"] == "array" {
        leaves(&schema["items"], &format!("{at}[]"), fields);
    } else {
        fields.insert(at.to_owned(), schema.clone());
    }
}

fn label(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 160
        && s.trim() == s
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}

pub fn validate(spec: &Spec) -> Result<()> {
    let view = &spec.view;
    if view.watch.as_deref().is_some_and(|key| !name(key, false)) {
        return Err("INVALID_RESOURCE $.view.watch expected a resource name".into());
    }
    let mut grants = BTreeSet::new();
    for (i, key) in view.grants.iter().enumerate() {
        if !name(key, false) || key == "public" || !grants.insert(key) {
            return Err(format!(
                "INVALID_GRANT $.view.grants[{i}] expected a unique grant"
            ));
        }
    }
    let mut used = BTreeSet::new();
    for (i, cmd) in spec.commands.iter().enumerate() {
        let at = format!("$.commands[{i}].grant");
        match &cmd.grant {
            Some(key) if grants.contains(key) && !cmd.scopes.iter().any(|s| s == "public") => {
                used.insert(key);
            }
            None if cmd.scopes.iter().any(|s| s == "public") => {}
            _ => {
                return Err(format!(
                    "INVALID_GRANT {at} expected a declared grant for non-public commands only"
                ));
            }
        }
        for dep in cmd.before.iter().chain(cmd.recover.iter()) {
            if spec
                .commands
                .iter()
                .any(|r| &r.id == dep && r.grant.is_some() && r.grant != cmd.grant)
            {
                return Err(format!(
                    "INCOMPATIBLE_GRANT {at} dependent read requires a different grant"
                ));
            }
        }
    }
    let mut fields = BTreeMap::new();
    leaves(&spec.object(&spec.output, true), "", &mut fields);
    // Review fields already require review scope. A separate grant is still
    // required, even for a reviewer. Host-only values are never candidates.
    leaves(&spec.object(&spec.review, true), "", &mut fields);
    let mut names = BTreeSet::new();
    let mut list = None;
    let mut groups = BTreeMap::new();
    for (i, g) in view.groups.iter().enumerate() {
        let at = format!("$.view.groups[{i}]");
        let key = g.path.rsplit('.').next().unwrap();
        if !label(&g.ko)
            || !label(&g.en)
            || !name(key, false)
            || !names.insert(("", key))
            || !fields
                .keys()
                .any(|k| k.starts_with(&format!("{}[].", g.path)))
            || g.path.contains("[]")
        {
            return Err(format!(
                "INVALID_GROUP {at} expected a uniquely named list and two labels"
            ));
        }
        groups.insert(g.path.as_str(), false);
    }
    for (i, c) in view.columns.iter().enumerate() {
        let at = format!("$.view.columns[{i}]");
        let Some(ty) = fields.remove(&c.path) else {
            return Err(format!(
                "INVALID_VIEW_PATH {at}.path expected an unused scalar session field"
            ));
        };
        let key = c.path.rsplit('.').next().unwrap();
        let root = c.path.split(['.', '[']).next().unwrap();
        if spec.review.contains_key(root)
            && (c.grant == "public"
                || super::schema::PRIVATE
                    .iter()
                    .any(|p| key.eq_ignore_ascii_case(p)))
        {
            return Err(format!(
                "PRIVATE_FIELD {at}.path review data needs a non-public grant and a safe leaf"
            ));
        }
        let mut namespace = "";
        if let Some((prefix, tail)) = c.path.split_once("[]") {
            if tail.contains("[]") {
                return Err(format!(
                    "MULTIPLE_LISTS {at}.path nested arrays are not supported"
                ));
            }
            if groups.is_empty() {
                if list.is_some_and(|p| p != prefix) {
                    return Err(format!(
                        "MULTIPLE_LISTS {at}.path declare each independent list in view.groups"
                    ));
                }
                list = Some(prefix);
            } else {
                let used = groups.get_mut(prefix).ok_or_else(|| {
                    format!("MISSING_GROUP {at}.path declare {prefix} in view.groups")
                })?;
                *used = true;
                namespace = prefix;
            }
        }
        if !names.insert((namespace, key)) {
            return Err(format!("DUPLICATE_COLUMN {at}.path duplicate output name"));
        }
        if c.grant != "public" {
            if !grants.contains(&c.grant) {
                return Err(format!(
                    "INVALID_GRANT {at}.grant expected a declared grant"
                ));
            }
            used.insert(&c.grant);
        }
        let valid = match c.unit.as_str() {
            "copy" | "colour" | "sheet" | "impression" | "pack" | "count" | "KRW" => {
                ty["type"] == "integer"
            }
            // UTC with a four-digit year. Range minima are unsigned by construction.
            "unixSeconds" => {
                ty["type"] == "integer"
                    && ty["maximum"].as_u64().is_some_and(|n| n <= 253_402_300_799)
            }
            "id" => ty.get("pattern").is_some(),
            "text" | "time" => ty["type"] == "string" && ty.get("pattern").is_none(),
            "boolean" => ty["type"] == "boolean",
            _ => false,
        };
        if !valid {
            return Err(format!(
                "INVALID_VIEW_UNIT {at}.unit incompatible with {}",
                c.path
            ));
        }
        if !label(&c.ko) || !label(&c.en) {
            return Err(format!("INVALID_LABEL {at} expected nonempty ko/en labels"));
        }
    }
    for (i, k) in view.omit.iter().enumerate() {
        if fields.remove(k).is_none() {
            return Err(format!(
                "INVALID_VIEW_PATH $.view.omit[{i}] expected an unused scalar session field"
            ));
        }
    }
    if let Some((k, _)) = fields.first_key_value() {
        return Err(format!(
            "UNCLASSIFIED_FIELD $.view declare {k} in columns or omit"
        ));
    }
    if let Some((unused, _)) = groups.iter().find(|(_, used)| !**used) {
        return Err(format!(
            "UNUSED_GROUP $.view.groups {unused} needs a visible leaf"
        ));
    }
    if used != grants {
        return Err("UNUSED_GRANT $.view.grants remove unused grants".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // Exercise view validation in isolation. No checkout fixtures or customer
    // workflows are required to run the compiler tests.
    fn policy() -> Value {
        json!({
            "version":1,"edges":{},"required":{},
            "types":{
                "List":{"items":{"items":"Item","max":5}},
                "Item":{"code":"id","placedAt":[0,4_294_967_295_u64]}
            },
            "output":{"records":"List","note":"id"},
            "view":{
                "watch":"orders","grants":["detail","owner"],
                "columns":[
                    {"path":"records.items[].code","grant":"public","unit":"id","ko":"번호","en":"Code"},
                    {"path":"records.items[].placedAt","grant":"detail","unit":"unixSeconds","ko":"시각","en":"Time"}
                ],
                "omit":["note"]
            },
            "commands":[
                {"id":"Save","action":"items.save","grant":"owner","access":"write","scopes":["review"],"from":["ready"],"input":{},"recover":"Status","description":"Save"},
                {"id":"Status","action":"items.status","grant":"owner","access":"read","scopes":["review"],"from":["unknown"],"input":{},"description":"Status"}
            ]
        })
    }

    fn check(doc: &Value) -> Result<()> {
        validate(&crate::input::decode(doc).unwrap())
    }

    #[test]
    fn independently_sized_tables_need_explicit_names_and_leaf_grants() {
        let mut doc = policy();
        doc["types"]["List"]["second"] = json!({"items":"Item","max":5});
        for mut column in doc["view"]["columns"].as_array().unwrap().clone() {
            column["path"] = json!(column["path"].as_str().unwrap().replace("items", "second"));
            doc["view"]["columns"].as_array_mut().unwrap().push(column);
        }
        assert!(check(&doc).unwrap_err().starts_with("MULTIPLE_LISTS"));
        doc["view"]["groups"] = json!([
            {"path":"records.items","ko":"목록","en":"Items"},
            {"path":"records.second","ko":"대안","en":"Alternatives"}
        ]);
        check(&doc).unwrap();
        for path in [
            "records.items",
            "records",
            "missing",
            "records.items[].code",
        ] {
            let mut broken = doc.clone();
            broken["view"]["groups"][1]["path"] = json!(path);
            assert!(check(&broken).is_err());
        }
        doc["view"]["columns"][3]["grant"] = json!("other");
        assert!(check(&doc).unwrap_err().starts_with("INVALID_GRANT"));
    }

    #[test]
    fn epoch_seconds_must_be_bounded_integers() {
        let mut doc = policy();
        check(&doc).unwrap();
        for wrong in [json!("text:20"), json!([0, 253_402_300_800u64])] {
            doc["types"]["Item"]["placedAt"] = wrong;
            let message = check(&doc).unwrap_err();
            assert!(
                message.contains("INVALID_VIEW_UNIT $.view.columns[1].unit"),
                "{message}"
            );
        }
    }

    #[test]
    fn malformed_policies_do_not_reach_a_handler() {
        let source = policy();
        check(&source).unwrap();
        for (path, replace, code) in [
            (
                "/view/columns/0/path",
                json!("unknown.id"),
                "INVALID_VIEW_PATH",
            ),
            (
                "/view/columns/1/path",
                json!("records.items[].code"),
                "INVALID_VIEW_PATH",
            ),
            ("/view/watch", json!("123"), "INVALID_RESOURCE"),
            ("/view/columns/1/grant", json!("ownre"), "INVALID_GRANT"),
            ("/view/columns/1/unit", json!("id"), "INVALID_VIEW_UNIT"),
            ("/view/columns/1/ko", json!(""), "INVALID_LABEL"),
            ("/view/omit", json!([]), "UNCLASSIFIED_FIELD"),
            ("/commands/0/grant", json!("public"), "INVALID_GRANT"),
            ("/commands/1/grant", json!("detail"), "INCOMPATIBLE_GRANT"),
            ("/view/grants", json!(["owner", "owner"]), "INVALID_GRANT"),
        ] {
            let mut doc = source.clone();
            *doc.pointer_mut(path).unwrap() = replace;
            let err = check(&doc).unwrap_err();
            assert!(err.starts_with(code) && err.contains("$."), "{path} {err}");
        }
    }
}
