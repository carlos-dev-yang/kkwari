//! Accepted API boundaries are checked independently of the feature tree.
//! A deliberate incompatible change must carry a higher feature version.
use serde_json::Value;
use std::{fs, path::Path};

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

pub fn check(engine: &Path, id: &str, data: Value, track: fn(&Path)) -> Result<(), String> {
    let file = engine.join(format!("published/{id}.json"));
    let bytes = match fs::read(&file) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("MISSING_BASELINE".into()),
    };
    track(&file);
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
    for byte in catalog.to_string().bytes() {
        n = (n ^ u64::from(byte)).wrapping_mul(0x100000001b3);
    }
    format!("{n:016x}")
}
