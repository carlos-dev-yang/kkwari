//! Accepted API boundaries are checked independently of the feature tree.
//! A deliberate incompatible change must carry a higher feature version.
use crate::wire;
use serde_json::Value;
use std::{collections::BTreeSet, fs, path::Path};

// A full build can detect a removed workflow only by starting with the
// independent approvals. Explicitly selected builds check just their IDs.
pub fn check_modules(engine: &Path, ids: &[String]) -> Result<(), String> {
    let entries = match fs::read_dir(engine.join("published")) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("INVALID_BASELINE engine/published".into()),
    };
    let mut approved = BTreeSet::new();
    for entry in entries {
        let name = entry
            .map_err(|_| "INVALID_BASELINE engine/published")?
            .file_name();
        if let Some(id) = name.to_str().and_then(|n| n.strip_suffix(".json"))
            && super::module_name(id)
        {
            approved.insert(id.to_owned());
        }
    }
    for id in ids {
        approved.remove(id);
    }
    if let Some(id) = approved.first() {
        return Err(format!(
            "features/{id}/contract.json MISSING_PUBLISHED_MODULE restore the workflow or review its removal together with engine/published/{id}.json"
        ));
    }
    Ok(())
}

fn surface(mut contract: Value) -> Value {
    if let Some(root) = contract.as_object_mut() {
        root.remove("fixture");
    }
    if let Some(items) = contract["commands"].as_array_mut() {
        for item in items {
            if let Some(obj) = item.as_object_mut() {
                obj.remove("description");
            }
        }
    }
    contract
}
fn difference(a: &Value, b: &Value, path: &str) -> Option<String> {
    if a == b {
        return None;
    }
    match (a, b) {
        (Value::Object(l), Value::Object(r)) => {
            for key in l.keys().chain(r.keys()) {
                let here = format!("{path}.{key}");
                if !l.contains_key(key) || !r.contains_key(key) {
                    return Some(here);
                }
                if let Some(at) = difference(&l[key], &r[key], &here) {
                    return Some(at);
                }
            }
        }
        (Value::Array(l), Value::Array(r)) => {
            for (i, (x, y)) in l.iter().zip(r).enumerate() {
                if let Some(at) = difference(x, y, &format!("{path}[{i}]")) {
                    return Some(at);
                }
            }
        }
        _ => (),
    }
    Some(path.to_owned())
}

pub fn check(engine: &Path, id: &str, data: Value) -> Result<(), String> {
    let file = engine.join(format!("published/{id}.json"));
    let bytes = match fs::read(&file) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("MISSING_BASELINE".into()),
    };
    super::watch(&file);
    let prior = crate::strict::parse(&bytes).map_err(|_| "INVALID_BASELINE")?;
    let version = prior["version"].as_u64().ok_or("INVALID_BASELINE")?;
    let current = data["version"].as_u64().ok_or("INVALID_VERSION")?;
    if current < version {
        return Err(format!("VERSION_ROLLBACK $.version expected >= {version}"));
    }
    if current == version
        && let Some(at) = difference(&surface(prior), &surface(data), "$")
    {
        return Err(format!(
            "VERSION_REQUIRED {at} published interface changed without a version increase"
        ));
    }
    Ok(())
}

// Deterministic change detector for this build, never an authorization token.
pub fn identity(catalog: &Value) -> String {
    let mut n = 0xcbf29ce484222325u64;
    // The catalogue already includes the two engine profiles. Add the
    // envelopes that transport its views and commands across the Worker.
    let bytes = serde_json::to_vec(&(wire::VIEW, wire::STREAM, catalog)).unwrap();
    for byte in bytes {
        n = (n ^ u64::from(byte)).wrapping_mul(0x100000001b3);
    }
    format!("{n:016x}")
}
