//! The native host and Wasm Worker validate incoming commands against the same generated fields.
use crate::strict::{Checked, Diagnostic, field, kind};
use crate::{Action, Scalar, codec::Wire};
use serde_json::Value;

pub fn intent(data: Value) -> Checked<Value> {
    let required = ["protocol", "call", "action", "revision", "input"];
    let packet = data
        .as_object()
        .ok_or_else(|| Diagnostic::new("INVALID_TYPE", "$", "object", kind(&data)))?;
    for (key, value) in packet {
        if key != "form" && !required.contains(&key.as_str()) {
            return Err(Diagnostic::new(
                "UNKNOWN_FIELD",
                &field("$", key),
                "stream member",
                kind(value),
            ));
        }
    }
    for k in required {
        if !packet.contains_key(k) {
            return Err(Diagnostic::new(
                "MISSING_FIELD",
                &field("$", k),
                "stream member",
                "missing",
            ));
        }
    }
    if data["protocol"] != crate::wire::STREAM {
        return Err(Diagnostic::new(
            "INCOMPATIBLE",
            "$.protocol",
            crate::wire::STREAM,
            kind(&data["protocol"]),
        ));
    }
    for (k, t) in [
        ("call", Scalar::UInt(1, u32::MAX.into())),
        ("revision", Scalar::Text(80)),
        ("form", Scalar::Boolean),
    ] {
        if let Some(value) = packet.get(k)
            && !t.accepts(value)
        {
            return Err(Diagnostic::new(
                "INVALID_TYPE",
                &field("$", k),
                "declared stream type",
                kind(value),
            ));
        }
    }
    command(data)
}

// view.send and stream.send have different envelopes, but the advertised
// action must accept the same JSON input and reject it at the same field.
pub(crate) fn command(mut data: Value) -> Checked<Value> {
    let action = Action::read(data["action"].clone()).ok_or_else(|| {
        Diagnostic::new(
            "UNKNOWN_ACTION",
            "$.action",
            "registered action",
            kind(&data["action"]),
        )
    })?;
    if data["form"] == true {
        data["input"] = crate::boundary::form(&data["action"], &data["input"], "$")?;
    } else {
        let args = data["input"].as_object().ok_or_else(|| {
            Diagnostic::new("INVALID_TYPE", "$.input", "object", kind(&data["input"]))
        })?;
        let fields = action.rule().fields;
        for (k, v) in args {
            let path = field("$.input", k);
            let f = fields
                .iter()
                .find(|f| f.name == k)
                .ok_or_else(|| Diagnostic::new("UNKNOWN_FIELD", &path, "action field", kind(v)))?;
            if !f.kind.accepts(v) {
                // strict::parse has already excluded non-integer numbers.
                let (code, expected) = match (f.kind, v) {
                    (Scalar::UInt(..), Value::Number(_)) => ("OUT_OF_RANGE", "integer in range"),
                    (Scalar::Text(_), Value::String(_)) => ("OUT_OF_RANGE", "text length in range"),
                    (Scalar::Choice(_), Value::String(_)) => ("INVALID_ENUM", "declared value"),
                    (Scalar::Id, Value::String(_)) => ("INVALID_FORMAT", "identifier"),
                    _ => ("INVALID_TYPE", "declared action type"),
                };
                return Err(Diagnostic::new(code, &path, expected, kind(v)));
            }
        }
        if let Some(f) = fields
            .iter()
            .find(|f| !f.optional && !args.contains_key(f.name))
        {
            return Err(Diagnostic::new(
                "MISSING_FIELD",
                &field("$.input", f.name),
                "action field",
                "missing",
            ));
        }
    }
    data.as_object_mut().unwrap().remove("form");
    Ok(data)
}
