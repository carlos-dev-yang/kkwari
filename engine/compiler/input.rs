//! Check the wire shapes before Serde converts a declaration to Rust.
//! In particular, an object can never be supplied as positional fields.
use super::schema::{Command, Result, Spec, Type};
use crate::strict::{Diagnostic, field, kind};
use serde_json::Value;

fn invalid(path: &str, expected: &str, value: &Value) -> String {
    serde_json::to_string(&Diagnostic::new(
        "INVALID_TYPE",
        path,
        expected,
        kind(value),
    ))
    .unwrap()
}

fn fields(data: &Value, at: &str) -> Result<()> {
    for (k, v) in data
        .as_object()
        .ok_or_else(|| invalid(at, "object", data))?
    {
        // [minimum,maximum] is the only positional type declaration.
        if v.as_array()
            .is_some_and(|a| a.len() != 2 || !a.iter().all(Value::is_u64))
            || serde_json::from_value::<Type>(v.clone()).is_err()
        {
            return Err(invalid(
                &field(at, k),
                "scalar, [min,max], record name or {items,max}",
                v,
            ));
        }
    }
    Ok(())
}

pub fn decode(data: &Value) -> Result<Spec> {
    if !data.is_object() {
        return Err(invalid("$", "object", data));
    }
    if !data["view"].is_object() {
        return Err(invalid("$.view", "view declaration", &data["view"]));
    }
    if let Some(source) = data["view"].get("watch").filter(|v| !v.is_string()) {
        return Err(invalid("$.view.watch", "resource name", source));
    }
    if let Some(groups) = data["view"].get("groups") {
        for (i, g) in groups
            .as_array()
            .ok_or_else(|| invalid("$.view.groups", "array", groups))?
            .iter()
            .enumerate()
        {
            let path = format!("$.view.groups[{i}]");
            if !g.is_object() {
                return Err(invalid(&path, "group object", g));
            }
            serde_json::from_value::<super::view::Group>(g.clone())
                .map_err(|e| format!("INVALID_GROUP {path} {e}"))?;
        }
    }
    if let Some(columns) = data["view"]["columns"].as_array() {
        for (i, column) in columns.iter().enumerate() {
            if !column.is_object() {
                return Err(invalid(
                    &format!("$.view.columns[{i}]"),
                    "column object",
                    column,
                ));
            }
            serde_json::from_value::<super::view::Column>(column.clone())
                .map_err(|e| format!("INVALID_COLUMN $.view.columns[{i}] {e}"))?;
        }
    }
    serde_json::from_value::<super::view::View>(data["view"].clone())
        .map_err(|e| format!("INVALID_VIEW $.view {e}"))?;
    for key in ["output", "internal", "review"] {
        if let Some(map) = data.get(key) {
            fields(map, &field("$", key))?;
        }
    }
    if let Some(types) = data.get("types") {
        for (k, model) in types
            .as_object()
            .ok_or_else(|| invalid("$.types", "object", types))?
        {
            fields(model, &field("$.types", k))?;
        }
    }
    if let Some(fixture) = data.get("fixture") {
        if !fixture.is_object() {
            return Err(invalid("$.fixture", "object", fixture));
        }
        for key in ["initial", "stats"] {
            if let Some(map) = fixture.get(key) {
                fields(map, &field("$.fixture", key))?;
            }
        }
        if let Some(clock) = fixture.get("clock").filter(|v| !v.is_boolean()) {
            return Err(invalid("$.fixture.clock", "boolean", clock));
        }
    }
    if let Some(commands) = data["commands"].as_array() {
        for (i, c) in commands.iter().enumerate() {
            let at = format!("$.commands[{i}]");
            if !c.is_object() {
                return Err(invalid(&at, "object", c));
            }
            for key in ["input", "request"] {
                if let Some(map) = c.get(key) {
                    fields(map, &field(&at, key))?;
                }
            }
            for key in [
                "id",
                "action",
                "description",
                "grant",
                "access",
                "query",
                "recover",
                "reply",
                "before",
            ] {
                if let Some(item) = c.get(key).filter(|v| !v.is_string()) {
                    return Err(invalid(&field(&at, key), "string", item));
                }
            }
            serde_json::from_value::<Command>(c.clone())
                .map_err(|e| format!("INVALID_COMMAND {at} {e}"))?;
        }
    }
    serde_json::from_value(data.clone()).map_err(|e| format!("INVALID_CONTRACT $ {e}"))
}
