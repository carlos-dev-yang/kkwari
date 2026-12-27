//! A publication author selects a subset of fields from a bound, grant-free
//! read. Only the approved read operation, freshness and editorial role are
//! publication-specific. Column identities, units and labels are shared.
use super::*;
use kkwari_engine::guard::shape::kind;

struct Policy {
    module: &'static str,
    property: &'static str,
    phases: &'static [&'static str],
    revision: &'static [&'static str],
    title: Option<&'static str>,
    resource: Option<&'static str>,
    live: bool,
}

// A source is a trusted binding, never a URL or a field expression from a page.
fn binding(action: &str) -> Option<Policy> {
    Some(match action {
        "press.estimate" => Policy {
            module: "press",
            property: "estimate",
            phases: &["pressReady"],
            revision: &["revision"],
            title: None,
            resource: None,
            live: true,
        },
        "workshop.read" => Policy {
            module: "booking",
            property: "workshop",
            phases: &["ready", "soldOut"],
            revision: &["workshop", "resourceVersion"],
            title: Some("title"),
            resource: Some("workshopId"),
            live: false,
        },
        _ => return None,
    })
}

fn columns<'a>(policy: &Policy, catalog: &'a Value) -> Vec<(&'a str, &'a Value)> {
    catalog["modules"][policy.module]["view"]["columns"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|c| {
            let (source, name) = c["path"].as_str()?.split_once('.')?;
            (source == policy.property
                && !name.contains('.')
                && c["grant"] == "public"
                && matches!(
                    c["unit"].as_str()?,
                    "copy" | "colour" | "sheet" | "impression" | "pack" | "KRW" | "text" | "time"
                ))
            .then_some((name, c))
        })
        .collect()
}

fn shapes(policy: &Policy, cmd: &Value) -> (Value, Value) {
    let mut inputs = list(
        cmd["inputSchema"].clone(),
        1,
        if policy.title.is_some() { 1 } else { 32 },
    );
    inputs["uniqueItems"] = json!(true);
    let mut names = list(string(64), 1, 32);
    names["uniqueItems"] = json!(true);
    (inputs, names)
}
fn permitted(policy: &Policy, cmd: &Value) -> bool {
    cmd["access"] == "read"
        && cmd["module"] == policy.module
        && cmd["scopes"]
            .as_array()
            .is_some_and(|a| a.contains(&json!("public")))
        && cmd["phases"]
            .as_array()
            .is_some_and(|a| a.contains(&json!("blank")))
}

// This is the author's view of the policy. The engine manifest can contain
// private views, hidden fields and write actions. Never copy it wholesale.
pub fn describe(catalog: &Value) -> Entries {
    let mut out = Entries::new();
    for cmd in catalog["commands"].as_array().unwrap() {
        let action = cmd["action"].as_str().unwrap();
        let Some(policy) = binding(action) else {
            continue;
        };
        if !permitted(&policy, cmd) {
            continue;
        }
        let (inputs, mut names) = shapes(&policy, cmd);
        let version = catalog["modules"][policy.module]["version"]
            .as_u64()
            .unwrap();
        names["items"]["enum"] = json!(
            columns(&policy, catalog)
                .iter()
                .map(|f| f.0)
                .collect::<Vec<_>>()
        );
        if let Some(title) = policy.title {
            names["contains"] = json!({"const":title});
        }
        let schema = object(
            &[
                ("version", uint(1, 1)),
                ("action", choice(&[action])),
                ("contract", uint(version, version)),
                ("inputs", inputs),
                ("fields", names),
            ],
            &[],
        );
        out.insert(action.to_owned(), schema);
    }
    out
}

pub fn compile(read: &mut Value, at: &str, catalog: &Value) -> Checked<()> {
    split(
        read,
        &["version", "action", "contract", "inputs", "fields"],
        &[],
        at,
    )?;
    check(&read["version"], &uint(1, 1), &format!("{at}.version"))?;
    let action = &read["action"];
    let key = format!("{at}.action");
    check(action, &string(80), &key)?;
    let deny = || {
        problem(
            "PUBLIC_READ_REQUIRED",
            &key,
            "approved, public, read-only command",
        )
    };
    let policy = binding(action.as_str().unwrap()).ok_or_else(deny)?;
    let cmd = catalog["commands"]
        .as_array()
        .unwrap()
        .iter()
        .find(|cmd| cmd["action"] == *action)
        .ok_or_else(deny)?;
    if !permitted(&policy, cmd) {
        return Err(deny());
    }
    let module = &catalog["modules"][policy.module];
    check(
        &read["contract"],
        &uint(1, u32::MAX as u64),
        &format!("{at}.contract"),
    )?;
    if read["contract"] != module["version"] {
        return Err(problem(
            "CONTRACT_MISMATCH",
            &format!("{at}.contract"),
            &module["version"].to_string(),
        ));
    }
    let (inputs, names) = shapes(&policy, cmd);
    check(&read["inputs"], &inputs, &format!("{at}.inputs"))?;
    check(&read["fields"], &names, &format!("{at}.fields"))?;
    let schema = &module["output"]["properties"][policy.property];
    let approved = columns(&policy, catalog);
    let mut columns = vec![];
    for (i, name) in read["fields"].as_array().unwrap().iter().enumerate() {
        let p = format!("{at}.fields[{i}]");
        let (key, column) = approved.iter().find(|f| name == f.0).ok_or_else(|| {
            Diagnostic::new(
                "PRIVATE_FIELD",
                &p,
                "approved publication field",
                kind(name),
            )
        })?;
        let unit = column["unit"].as_str().unwrap();
        let expected = if matches!(unit, "text" | "time") {
            "string"
        } else {
            "integer"
        };
        if schema["properties"][*key]["type"] != expected
            || !schema["required"]
                .as_array()
                .is_some_and(|a| a.contains(name))
        {
            return Err(problem(
                "FIELD_DRIFT",
                &p,
                "required engine field with the approved type",
            ));
        }
        columns
            .push(json!({"name":key, "unit":unit, "labels":{"ko":column["ko"],"en":column["en"]}}));
    }
    if let Some(title) = policy.title {
        if !read["fields"].as_array().unwrap().contains(&json!(title)) {
            return Err(problem("MISSING_TITLE", &format!("{at}.fields"), title));
        }
        read["heading"] = json!(title);
    }
    if let Some(key) = policy.resource {
        if !cmd["inputSchema"]["required"]
            .as_array()
            .is_some_and(|a| a.contains(&json!(key)))
        {
            return Err(problem("FIELD_DRIFT", at, "required resource identifier"));
        }
        read["resource"] = json!(key);
    }
    read["live"] = json!(policy.live);
    read["columns"] = json!(columns);
    read["inputSchema"] = cmd["inputSchema"].clone();
    read["module"] = json!(policy.module);
    read["phases"] = json!(policy.phases);
    read["revision"] = json!(policy.revision);
    Ok(())
}
