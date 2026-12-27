//! One explicit codec for decimal text, separate from JSON commands.
//! Form entries are pairs, so repeated names survive until validation.
use crate::strict::{Checked, Diagnostic, field};
use crate::{Action, Scalar, codec::Wire};
use serde_json::{Map, Value};

pub use crate::strict::kind;

pub fn settings(value: &Value, path: &str) -> Checked<()> {
    let map = value
        .as_object()
        .ok_or_else(|| Diagnostic::new("INVALID_TYPE", path, "object", kind(value)))?;
    for (k, v) in map {
        if !matches!(k.as_str(), "drop" | "compete") {
            return Err(Diagnostic::new(
                "UNKNOWN_FIELD",
                &field(path, k),
                "declared field",
                kind(v),
            ));
        }
        if !v.is_boolean() {
            return Err(Diagnostic::new(
                "INVALID_TYPE",
                &field(path, k),
                "boolean",
                kind(v),
            ));
        }
    }
    Ok(())
}

pub fn form(action: &Value, pairs: &Value, path: &str) -> Checked<Value> {
    let action = Action::read(action.clone()).ok_or_else(|| {
        Diagnostic::new(
            "UNKNOWN_ACTION",
            &field(path, "action"),
            "registered command",
            kind(action),
        )
    })?;
    let path = field(path, "input");
    let entries = pairs
        .as_array()
        .ok_or_else(|| Diagnostic::new("INVALID_TYPE", &path, "array", kind(pairs)))?;
    let fields = action.rule().fields;
    let mut result = Map::new();
    for (i, pair) in entries.iter().enumerate() {
        let invalid = || {
            Diagnostic::new(
                "INVALID_ENTRY",
                &format!("{path}[{i}]"),
                "[name,value]",
                kind(pair),
            )
        };
        let pair = pair
            .as_array()
            .filter(|p| p.len() == 2)
            .ok_or_else(invalid)?;
        let key = pair[0].as_str().ok_or_else(invalid)?;
        let at = field(&path, key);
        let value = &pair[1];
        let diagnostic = |code, expected| Diagnostic::new(code, &at, expected, kind(value));
        let spec = fields
            .iter()
            .find(|f| f.name == key)
            .ok_or_else(|| diagnostic("UNKNOWN_FIELD", "declared field"))?;
        if result.contains_key(key) {
            return Err(diagnostic("DUPLICATE_KEY", "unique field"));
        }
        let decoded = match spec.kind {
            Scalar::UInt(_, _) => {
                let s = value
                    .as_str()
                    .ok_or_else(|| diagnostic("INVALID_TYPE", "decimal string"))?;
                let n = s
                    .parse::<u64>()
                    .ok()
                    .filter(|n| n.to_string() == s)
                    .ok_or_else(|| diagnostic("INVALID_FORMAT", "canonical unsigned decimal"))?;
                Value::from(n)
            }
            _ => value.clone(),
        };
        if !spec.kind.accepts(&decoded) {
            return Err(diagnostic("INVALID_INPUT", "declared type and range"));
        }
        result.insert(key.to_owned(), decoded);
    }
    if let Some(f) = fields.iter().find(|f| !result.contains_key(f.name)) {
        return Err(Diagnostic::new(
            "MISSING_FIELD",
            &field(&path, f.name),
            "required field",
            "missing",
        ));
    }
    Ok(Value::Object(result))
}

// Validate cursors even for messages that are coalesced and never become
// application facts. The feature still validates the complete selected fact.
fn cursor(value: &Value, key: &str, upper: u64) -> Checked<()> {
    let p = field("$", key);
    let v = value
        .get(key)
        .ok_or_else(|| Diagnostic::new("MISSING_FIELD", &p, "positive integer", "missing"))?;
    if v.as_u64().is_some_and(|n| (1..=upper).contains(&n)) {
        return Ok(());
    }
    Err(Diagnostic::new(
        "INVALID_CURSOR",
        &p,
        format!("1..={upper}"),
        kind(v),
    ))
}

pub fn decode(mode: &str, value: Value) -> Checked<Value> {
    match mode {
        "form" => {
            if !value.as_object().is_some_and(|m| {
                m.len() == 2 && m.contains_key("action") && m.contains_key("input")
            }) {
                return Err(Diagnostic::new(
                    "INVALID_FORM",
                    "$",
                    "action and input",
                    kind(&value),
                ));
            }
            form(&value["action"], &value["input"], "$")
        }
        "settings" => {
            settings(&value, "$")?;
            Ok(value)
        }
        "changes" => {
            let map = value
                .as_object()
                .filter(|f| (1..=32).contains(&f.len()))
                .ok_or_else(|| {
                    Diagnostic::new("INVALID_CURSOR", "$", "nonempty version map", kind(&value))
                })?;
            for key in map.keys() {
                if !(1..=32).contains(&key.len())
                    || !key
                        .bytes()
                        .all(|x| x.is_ascii_lowercase() || x.is_ascii_digit())
                {
                    return Err(Diagnostic::new(
                        "INVALID_CURSOR",
                        "$",
                        "module name",
                        "string",
                    ));
                }
                cursor(&value, key, u64::from(u32::MAX))?;
            }
            Ok(value)
        }
        "samples" => {
            cursor(&value, "revision", u64::from(u32::MAX))?;
            cursor(&value, "asOf", crate::strict::SAFE)?;
            Ok(value)
        }
        "json" => Ok(value),
        "stream.send" => crate::stream::intent(value),
        _ => Err(Diagnostic::new(
            "UNKNOWN_CODEC",
            "$",
            "declared codec",
            "string",
        )),
    }
}

#[cfg(test)]
mod stream_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn cursors_must_be_integers_before_coalescing() {
        for bad in [
            json!("1"),
            json!(true),
            json!(-1),
            json!(0),
            json!(4294967296u64),
            Value::Null,
        ] {
            let e = decode("changes", json!({"social":1,"market":bad})).unwrap_err();
            assert_eq!(e.path, "$.market");
            let e = decode("samples", json!({"revision":bad,"asOf":5})).unwrap_err();
            assert_eq!(e.path, "$.revision");
        }
        for bad in [json!({}), json!([]), json!({"":1})] {
            assert!(decode("changes", bad).is_err())
        }
        assert!(decode("changes", json!({"social":2,"market":7})).is_ok());
        assert!(decode("samples", json!({"revision":8,"asOf":8})).is_ok());
        assert!(decode("samples", json!({"revision":1,"asOf":"7"})).is_err());
    }
}
