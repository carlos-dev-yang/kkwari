use super::*;

fn hello(v: &Value, at: &str) -> Checked<()> {
    check(&v["scope"], &scope(), &format!("{at}.scope"))?;
    profile(&v["profile"], &format!("{at}.profile"))
}
fn wire(value: &Value, at: &str) -> Checked<()> {
    let path = crate::strict::field(at, "wireId");
    check(&value["wireId"], &string(64), &path)?;
    if value["wireId"] != crate::WIRE_ID {
        return Err(Diagnostic::new(
            "INCOMPATIBLE",
            &path,
            "matching feature contract",
            "string",
        ));
    }
    Ok(())
}
fn stamp() -> Value {
    object(
        &[
            ("contract", string(80)),
            ("generation", id()),
            ("revision", uint(1, u32::MAX.into())),
        ],
        &[],
    )
}
pub(super) fn effect(value: &Value, at: &str) -> Checked<()> {
    let action = &value["action"];
    let spec = command_spec(catalog(), action, &format!("{at}.action"))?;
    if !spec["requestSchema"].is_object() {
        return Err(Diagnostic::new(
            "UNKNOWN_EFFECT",
            &format!("{at}.action"),
            "service action",
            kind(action),
        ));
    }
    check(
        &value["input"],
        &spec["requestSchema"],
        &format!("{at}.input"),
    )
}

fn recorded_view(scope: &Value) -> Value {
    let mut view = catalog()["outputSchema"].clone();
    extend(&mut view, "internal");
    if scope == "review" {
        extend(&mut view, "review")
    }
    view["properties"]["stamp"] = object(
        &[
            ("contract", string(80)),
            ("revision", uint(1, u32::MAX.into())),
        ],
        &[],
    );
    view["required"]
        .as_array_mut()
        .unwrap()
        .push(json!("stamp"));
    view
}

pub(super) fn request(mode: &str, data: &Value) -> Checked<()> {
    match mode {
        "/lab/open" => {
            split(data, &["scope", "profile", "wireId"], &["mode"], "$")?;
            hello(data, "$")?;
            wire(data, "$")?;
            if let Some(m) = data.get("mode") {
                check(m, &choice(&["wasm", "native"]), "$.mode")?
            }
            return Ok(());
        }
        "/lab/close" | "/studio/close" => split(data, &["token"], &[], "$")?,
        "/api/booking" | "/api/effect" | "/studio/effect" => {
            let optional: &[&str] = if mode == "/studio/effect" {
                &[]
            } else {
                &["settings"]
            };
            split(data, &["token", "request"], optional, "$")?;
            split(&data["request"], &["action", "input"], &[], "$.request")?;
            effect(&data["request"], "$.request")?;
        }
        "/engine/send" | "/studio/send" => {
            let lab = mode == "/engine/send";
            let optional: &[&str] = if lab { &["settings"] } else { &[] };
            split(data, &["token", "event"], optional, "$")?;
            let ev = &data["event"];
            match ev["type"].as_str() {
                Some("open") if lab => {
                    split(
                        ev,
                        &["type", "profile", "scope", "generation", "wireId"],
                        &[],
                        "$.event",
                    )?;
                    hello(ev, "$.event")?;
                    wire(ev, "$.event")?;
                    check(&ev["generation"], &id(), "$.event.generation")?;
                }
                Some("form") => {
                    split(ev, &["type", "stamp", "action", "input"], &[], "$.event")?;
                    check(&ev["stamp"], &stamp(), "$.event.stamp")?;
                    crate::boundary::form(&ev["action"], &ev["input"], "$.event")?;
                }
                Some("dispatch") => {
                    split(ev, &["type", "stamp", "action", "input"], &[], "$.event")?;
                    check(&ev["stamp"], &stamp(), "$.event.stamp")?;
                    input(ev, catalog(), "$.event")?;
                }
                _ => {
                    return Err(Diagnostic::new(
                        "INVALID_EVENT",
                        "$.event.type",
                        if lab {
                            "open, form or dispatch"
                        } else {
                            "form or dispatch"
                        },
                        kind(&ev["type"]),
                    ));
                }
            }
        }
        _ => {
            return Err(Diagnostic::new(
                "NOT_FOUND",
                "$",
                "known boundary",
                "unknown",
            ));
        }
    }
    check(&data["token"], &id(), "$.token")?;
    if let Some(s) = data.get("settings") {
        crate::boundary::settings(s, "$.settings")?
    }
    Ok(())
}

pub(super) fn trace(t: &Value) -> Checked<()> {
    split(t, &["format", "frames"], &[], "$")?;
    check(&t["format"], &choice(&["relay.trace/1"]), "$.format")?;
    let frames = t["frames"]
        .as_array()
        .ok_or_else(|| Diagnostic::new("INVALID_TYPE", "$.frames", "array", kind(&t["frames"])))?;
    if !(1..=128).contains(&frames.len()) {
        return Err(Diagnostic::new(
            "OUT_OF_RANGE",
            "$.frames",
            "1..128 frames",
            "array",
        ));
    }
    let view = recorded_view(&frames[0]["event"]["scope"]);
    for (i, f) in frames.iter().enumerate() {
        let at = format!("$.frames[{i}]");
        split(f, &["event", "view"], &["effect", "rejected"], &at)?;
        if let Some(code) = f.get("rejected") {
            if f["event"]["type"] != "dispatch" || f.get("effect").is_some() {
                return Err(Diagnostic::new(
                    "INVALID_REJECTION",
                    &format!("{at}.rejected"),
                    "refused dispatch without effect",
                    kind(code),
                ));
            }
            check(
                code,
                &choice(&["NOT_ALLOWED", "INVALID_INPUT"]),
                &format!("{at}.rejected"),
            )?;
        }
        let event = &f["event"];
        let path = format!("{at}.event");
        match event["type"].as_str() {
            Some("open") if i == 0 => {
                split(event, &["type", "scope", "profile"], &[], &path)?;
                hello(event, &path)?;
            }
            Some("dispatch") if i > 0 => {
                split(event, &["type", "action", "input"], &[], &path)?;
                input(event, catalog(), &path)?;
            }
            Some("settle") if i > 0 => {
                split(event, &["type", "ticket", "response"], &[], &path)?;
                check(
                    &event["ticket"],
                    &uint(1, u32::MAX.into()),
                    &format!("{path}.ticket"),
                )?;
                // A captured backend reply is allowed to be malformed. Its
                // rejection by the feature is part of the expected behavior.
            }
            _ => {
                return Err(Diagnostic::new(
                    "INVALID_EVENT",
                    &format!("{path}.type"),
                    "ordered event",
                    kind(&event["type"]),
                ));
            }
        }
        if let Some(e) = f.get("effect") {
            let path = format!("{at}.effect");
            split(e, &["action", "input", "ticket", "afterMs"], &[], &path)?;
            check(
                &e["ticket"],
                &uint(1, u32::MAX.into()),
                &format!("{path}.ticket"),
            )?;
            check(&e["afterMs"], &uint(0, 60_000), &format!("{path}.afterMs"))?;
            effect(e, &path)?;
        }
        check(&f["view"], &view, &format!("{at}.view"))?;
    }
    Ok(())
}
