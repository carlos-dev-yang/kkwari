use super::*;
use crate::strict::{SAFE, field};

pub(super) fn initial() -> Value {
    let mut initial = object(&[], &[("now", uint(1, SAFE - 100_000_000_000))]);
    extend(&mut initial, "initial");
    initial
}
pub(super) fn faults() -> Value {
    object(
        &[],
        &[
            ("drop", boolean()),
            ("compete", boolean()),
            ("offline", boolean()),
            ("malformed", boolean()),
            ("revoke", boolean()),
            ("elapseMs", uint(0, 86_400_000)),
        ],
    )
}
// Public projections can also be fixed at the end of individual commands.
// Only codes a feature can actually publish are valid in an oracle.
fn problem(v: &Value, at: &str) -> Checked<()> {
    if let Some(code) = v.get("code")
        && serde_json::from_value::<crate::Problem>(code.clone()).is_err()
    {
        return Err(Diagnostic::new(
            "INVALID_ENUM",
            &format!("{at}.code"),
            "declared problem code",
            kind(code),
        ));
    }
    Ok(())
}

fn expected(v: &Value) -> Checked<()> {
    let output = &catalog()["outputSchema"];
    let actions = &output["properties"]["actions"];
    let mut schema = output.clone();
    extend(&mut schema, "stats");
    let props = &mut schema["properties"];
    props.as_object_mut().unwrap().remove("phase");
    props["phases"] = list(output["properties"]["phase"].clone(), 1, 128);
    props["effects"] = list(actions["items"].clone(), 0, 128);
    props["forbid"] = list(actions["items"].clone(), 1, 128);
    props["actionHistory"] = list(actions.clone(), 1, 128);
    schema["required"] = json!(["phases", "effects"]);
    if let Some(reqs) = v["requests"].as_array() {
        for (i, r) in reqs.iter().enumerate() {
            let at = format!("$.expect.requests[{i}]");
            split(r, &["action", "input", "afterMs"], &[], &at)?;
            transport::effect(r, &at)?;
            check(&r["afterMs"], &uint(0, 60_000), &format!("{at}.afterMs"))?;
        }
    }
    // A request has an action-dependent object shape checked just above.
    let mut rest = v.clone();
    if let Some(o) = rest.as_object_mut()
        && let Some(reqs) = o.remove("requests")
    {
        let n = reqs
            .as_array()
            .ok_or_else(|| {
                Diagnostic::new("INVALID_TYPE", "$.expect.requests", "array", kind(&reqs))
            })?
            .len();
        if n > 128 {
            return Err(Diagnostic::new(
                "OUT_OF_RANGE",
                "$.expect.requests",
                "0..128 items",
                "array",
            ));
        }
    }
    check(&rest, &schema, "$.expect")?;
    problem(v, "$.expect")
}

// A well-typed flag can still be a no-op, e.g. an offline network
// on a local calculation. A scenario must actually describe the workflow.
fn settings(f: &Value, spec: &Value, at: &str) -> Checked<()> {
    let module = &catalog()["modules"][spec["module"].as_str().unwrap()];
    let unused = |key: &str, expected| {
        Diagnostic::new("UNUSED_SETTING", &field(at, key), expected, kind(&f[key]))
    };
    let conflict = |key: &str| {
        Diagnostic::new(
            "CONFLICTING_SETTINGS",
            &field(at, key),
            "compatible conditions",
            kind(&f[key]),
        )
    };
    if f.get("elapseMs").is_some() && module["clock"] != true {
        return Err(unused("elapseMs", "service with a clock"));
    }
    if spec["access"] == "local" {
        for key in ["drop", "offline", "malformed", "compete", "revoke"] {
            if f[key] == true {
                return Err(unused(key, "service action"));
            }
        }
    }
    if f["drop"] == true {
        if spec["access"] != "write" {
            return Err(unused("drop", "write action"));
        }
        if f["offline"] == true || f["malformed"] == true || f["revoke"] == true {
            return Err(conflict("drop"));
        }
    }
    if f["compete"] == true {
        if !module["compete"]
            .as_array()
            .unwrap()
            .contains(&spec["action"])
        {
            return Err(unused("compete", "write with a declared competitor"));
        }
        if f["offline"] == true || f["malformed"] == true || f["revoke"] == true {
            return Err(conflict("compete"));
        }
    }
    if f["malformed"] == true && (f["offline"] == true || f["revoke"] == true) {
        return Err(conflict("malformed"));
    }
    Ok(())
}

pub(super) fn validate(s: &Value) -> Checked<()> {
    split(
        s,
        &["name", "scope", "steps", "expect"],
        &["profile", "initial"],
        "$",
    )?;
    check(&s["name"], &string(100), "$.name")?;
    check(&s["scope"], &scope(), "$.scope")?;
    if let Some(p) = s.get("profile") {
        profile(p, "$.profile")?
    }
    if let Some(p) = s.get("initial") {
        check(p, &initial(), "$.initial")?
    }
    let steps = s["steps"]
        .as_array()
        .ok_or_else(|| Diagnostic::new("INVALID_TYPE", "$.steps", "array", kind(&s["steps"])))?;
    if !(1..=50).contains(&steps.len()) {
        return Err(Diagnostic::new(
            "OUT_OF_RANGE",
            "$.steps",
            "1..50 items",
            "array",
        ));
    }
    let catalog = catalog();
    let flags = faults();
    let mut owner = None;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("$.steps[{i}]");
        split(
            step,
            &["action"],
            &["input", "faults", "reject", "expect"],
            &at,
        )?;
        input(step, catalog, &at)?;
        let spec = command_spec(catalog, &step["action"], &format!("{at}.action"))?;
        if let Some(oracle) = step.get("expect") {
            let path = format!("{at}.expect");
            check(oracle, &catalog["outputSchema"], &path)?;
            problem(oracle, &path)?;
        }
        if let Some(reject) = step.get("reject") {
            check(
                reject,
                &choice(&["NOT_ALLOWED", "INVALID_INPUT"]),
                &format!("{at}.reject"),
            )?;
            if step.get("faults").is_some() {
                return Err(Diagnostic::new(
                    "UNUSED_SETTING",
                    &format!("{at}.faults"),
                    "absent for rejected command",
                    "object",
                ));
            }
        }
        if step["reject"] != "NOT_ALLOWED"
            && (!spec["scopes"].as_array().unwrap().contains(&s["scope"])
                || (s["profile"]["writes"] == false && spec["access"] == "write"))
        {
            return Err(Diagnostic::new(
                "NOT_ALLOWED",
                &format!("{at}.action"),
                "authorized action",
                "command",
            ));
        }
        if let Some(f) = step.get("faults") {
            let path = format!("{at}.faults");
            check(f, &flags, &path)?;
            settings(f, spec, &path)?;
        }
        if step.get("reject").is_none() && *owner.get_or_insert(&spec["module"]) != &spec["module"]
        {
            return Err(Diagnostic::new(
                "WRONG_MODULE",
                &format!("{at}.action"),
                "one workflow per scenario",
                "command",
            ));
        }
    }
    if let Some(data) = s["initial"].as_object() {
        let action = command_spec(catalog, &steps[0]["action"], "$.steps[0].action")?;
        let module = &catalog["modules"][owner.unwrap_or(&action["module"]).as_str().unwrap()];
        for (key, value) in data {
            if !(key == "now" && module["clock"] == true)
                && module["initial"]["properties"].get(key).is_none()
            {
                return Err(Diagnostic::new(
                    "UNUSED_SETTING",
                    &field("$.initial", key),
                    "initial field for this workflow",
                    kind(value),
                ));
            }
        }
    }
    expected(&s["expect"])
}
