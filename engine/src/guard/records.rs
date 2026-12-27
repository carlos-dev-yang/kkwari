//! Read-only service samples are data. Declarative records never decide
//! whether an action should run. They bind exact requests to typed facts.
use super::*;

pub(super) fn validate(id: &str, data: &Value) -> Checked<()> {
    let catalog = catalog();
    let invalid = || Diagnostic::new("INVALID_FIXTURE", "$", "typed read-only module", "module");
    let Some(module) = catalog["modules"].get(id) else {
        return Err(invalid());
    };
    let commands = catalog["commands"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["module"] == id && c["requestSchema"].is_object())
        .collect::<Vec<_>>();
    if module["clock"] == true
        || commands.is_empty()
        || commands
            .iter()
            .any(|c| c["access"] != "read" || !c["replySchema"].is_object())
        || ["initial", "stats"]
            .iter()
            .any(|k| !module[*k]["properties"].as_object().unwrap().is_empty())
    {
        return Err(invalid());
    }
    let rows = data
        .as_array()
        .ok_or_else(|| Diagnostic::new("INVALID_TYPE", "$", "array", kind(data)))?;
    if !(1..=256).contains(&rows.len()) {
        return Err(Diagnostic::new(
            "OUT_OF_RANGE",
            "$",
            "1..256 facts",
            "array",
        ));
    }
    for (i, row) in rows.iter().enumerate() {
        let at = format!("$[{i}]");
        split(row, &["action", "input", "data"], &[], &at)?;
        let spec = command_spec(catalog, &row["action"], &format!("{at}.action"))?;
        if spec["module"] != id || spec["access"] != "read" {
            return Err(Diagnostic::new(
                "WRONG_MODULE",
                &format!("{at}.action"),
                "local read request",
                "command",
            ));
        }
        transport::effect(row, &at)?;
        check(&row["data"], &spec["replySchema"], &format!("{at}.data"))?;
        if rows[..i]
            .iter()
            .any(|r| r["action"] == row["action"] && r["input"] == row["input"])
        {
            return Err(Diagnostic::new(
                "DUPLICATE_REQUEST",
                &format!("{at}.input"),
                "unique action and input",
                "object",
            ));
        }
    }
    Ok(())
}
