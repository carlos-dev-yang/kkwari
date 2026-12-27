//! The exact subset emitted by kkwari. Unknown schema kinds are errors;
//! no coercion, auto-filling a supplied null, or default "accept".
use crate::strict::{Checked, Diagnostic, field};
use serde_json::{Map, Value, json};

pub use crate::boundary::kind;
pub fn object(required: &[(&str, Value)], optional: &[(&str, Value)]) -> Value {
    let properties: Map<String, Value> = required
        .iter()
        .chain(optional)
        .map(|(k, v)| (k.to_string(), v.clone()))
        .collect();
    json!({"type":"object","properties":properties,"additionalProperties":false,
        "required":required.iter().map(|(k,_)|k).collect::<Vec<_>>()})
}
pub fn string(max: usize) -> Value {
    json!({"type":"string","minLength":1,"maxLength":max})
}
pub fn id() -> Value {
    json!({"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"})
}
pub fn boolean() -> Value {
    json!({"type":"boolean"})
}
pub fn uint(min: u64, max: u64) -> Value {
    json!({"type":"integer","minimum":min,"maximum":max})
}
pub fn list(item: Value, min: usize, max: usize) -> Value {
    json!({"type":"array","items":item,"minItems":min,"maxItems":max})
}
pub fn choice(values: &[&str]) -> Value {
    json!({"type":"string","enum":values})
}
pub fn check(value: &Value, schema: &Value, path: &str) -> Checked<()> {
    let error = |code, expected: &str| Diagnostic::new(code, path, expected, kind(value));
    let t = schema["type"]
        .as_str()
        .ok_or_else(|| error("BAD_SCHEMA", "declared type"))?;
    if kind(value) != t {
        return Err(error("INVALID_TYPE", t));
    }
    if let Some(values) = schema["enum"].as_array()
        && !values.contains(value)
    {
        return Err(error("INVALID_ENUM", "declared value"));
    }
    match value {
        Value::Object(obj) => {
            let fields = schema["properties"]
                .as_object()
                .ok_or_else(|| error("BAD_SCHEMA", "properties"))?;
            for key in schema["required"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if !obj.contains_key(key) {
                    return Err(Diagnostic::new(
                        "MISSING_FIELD",
                        &field(path, key),
                        fields[key]["type"].as_str().unwrap_or("field"),
                        "missing",
                    ));
                }
            }
            for (key, v) in obj {
                let at = field(path, key);
                let spec = fields.get(key).ok_or_else(|| {
                    Diagnostic::new("UNKNOWN_FIELD", &at, "declared field", kind(v))
                })?;
                check(v, spec, &at)?;
            }
        }
        Value::Array(xs) => {
            let min = schema["minItems"].as_u64().unwrap_or(0);
            let max = schema["maxItems"].as_u64().unwrap_or(1024);
            if !(min..=max).contains(&(xs.len() as u64)) {
                return Err(error("OUT_OF_RANGE", &format!("{min}..{max} items")));
            }
            for (i, x) in xs.iter().enumerate() {
                if schema["uniqueItems"] == true && xs[..i].contains(x) {
                    return Err(Diagnostic::new(
                        "DUPLICATE_ITEM",
                        &format!("{path}[{i}]"),
                        "unique item",
                        kind(x),
                    ));
                }
                check(x, &schema["items"], &format!("{path}[{i}]"))?
            }
        }
        Value::Number(n) => {
            let min = schema["minimum"].as_u64().unwrap_or(0);
            let max = schema["maximum"].as_u64().unwrap_or(crate::strict::SAFE);
            if !n.as_u64().is_some_and(|x| (min..=max).contains(&x)) {
                return Err(error("OUT_OF_RANGE", &format!("integer {min}..{max}")));
            }
        }
        Value::String(s) => {
            let min = schema["minLength"].as_u64().unwrap_or(0);
            let max = schema["maxLength"].as_u64().unwrap_or(4096);
            if !(min..=max).contains(&(s.chars().count() as u64)) {
                return Err(error("OUT_OF_RANGE", &format!("{min}..{max} characters")));
            }
            if schema.get("pattern").is_some() && !crate::valid_id(s) {
                return Err(error("INVALID_FORMAT", "identifier"));
            }
        }
        Value::Bool(_) => {}
        Value::Null => return Err(error("INVALID_TYPE", "non-null")),
    }
    Ok(())
}

// Validate the envelope while deferring the fields whose exact schema
// depends on a discriminator (command name, frame type, etc.).
pub fn split(value: &Value, required: &[&str], optional: &[&str], path: &str) -> Checked<()> {
    let Some(obj) = value.as_object() else {
        return Err(Diagnostic::new("INVALID_TYPE", path, "object", kind(value)));
    };
    for key in required {
        if !obj.contains_key(*key) {
            return Err(Diagnostic::new(
                "MISSING_FIELD",
                &field(path, key),
                "field",
                "missing",
            ));
        }
    }
    for (key, v) in obj {
        if !required.contains(&key.as_str()) && !optional.contains(&key.as_str()) {
            return Err(Diagnostic::new(
                "UNKNOWN_FIELD",
                &field(path, key),
                "declared field",
                kind(v),
            ));
        }
    }
    Ok(())
}
