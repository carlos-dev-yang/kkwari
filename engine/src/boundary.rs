//! One explicit codec for decimal text, separate from JSON commands.
//! Form entries are pairs, so repeated names survive until validation.
use crate::strict::{Checked, Diagnostic, field};
use crate::{Action, Scalar, codec::Wire};
use serde_json::{Map, Value};

pub use crate::strict::kind;

// Once a form value has been decoded, both transports use the same field
// contract. Invalid syntax never gets this far or reaches a workflow.
pub(crate) fn check_input(scalar: Scalar, value: &Value, path: &str) -> Checked<()> {
    if scalar.accepts(value) {
        return Ok(());
    }
    let (code, expected) = match (scalar, value) {
        (Scalar::UInt(..), Value::Number(_)) => ("OUT_OF_RANGE", "integer in range"),
        (Scalar::Text(_), Value::String(_)) => ("OUT_OF_RANGE", "text length in range"),
        (Scalar::Choice(_), Value::String(_)) => ("INVALID_ENUM", "declared value"),
        (Scalar::Id, Value::String(_)) => ("INVALID_FORMAT", "identifier"),
        _ => ("INVALID_TYPE", "declared action type"),
    };
    Err(Diagnostic::new(code, path, expected, kind(value)))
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
        check_input(spec.kind, &decoded, &at)?;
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
