//! Development-only ingress. Both the CLI and the HTTP lab validate
//! untrusted UTF-8 BEFORE any JS parser sees it. Excluded from client.wasm.
mod records;
mod scenario;
pub mod shape;
mod transport;
use crate::strict::{Checked, Diagnostic, parse};
use serde_json::{Value, json};
use shape::*;

fn catalog() -> &'static Value {
    static CATALOG: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    CATALOG.get_or_init(crate::describe)
}

fn extend(schema: &mut Value, part: &str) {
    for module in catalog()["modules"].as_object().unwrap().values() {
        schema["properties"]
            .as_object_mut()
            .unwrap()
            .extend(module[part]["properties"].as_object().unwrap().clone());
    }
}

fn profile(value: &Value, path: &str) -> Checked<()> {
    check(
        value,
        &object(
            &[
                ("protocol", uint(1, 65535)),
                ("schema", uint(1, 65535)),
                ("api", uint(1, 65535)),
                ("state", uint(1, 65535)),
                ("writes", boolean()),
            ],
            &[],
        ),
        path,
    )?;
    if serde_json::from_value::<crate::Profile>(value.clone())
        .ok()
        .is_none_or(|p| p.contract().is_none())
    {
        return Err(Diagnostic::new(
            "INCOMPATIBLE",
            path,
            "supported profile",
            "object",
        ));
    }
    Ok(())
}

fn scope() -> Value {
    choice(&["public", "propose", "review"])
}

fn command_spec<'a>(catalog: &'a Value, name: &Value, at: &str) -> Checked<&'a Value> {
    check(name, &string(80), at)?;
    catalog["commands"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["action"] == *name)
        .ok_or_else(|| Diagnostic::new("UNKNOWN_ACTION", at, "registered command", "string"))
}

fn input(cmd: &Value, catalog: &Value, path: &str) -> Checked<()> {
    let spec = command_spec(catalog, &cmd["action"], &format!("{path}.action"))?;
    check(
        cmd.get("input").unwrap_or(&json!({})),
        &spec["inputSchema"],
        &format!("{path}.input"),
    )
}

// A strict JSON rejection can still be a well-formed MCP tool request.
// Read only the reply address. Serde rejects repeated (even escaped) IDs.
// No tool name, arguments or other caller data can be recovered this way.
#[cfg(not(target_arch = "wasm32"))]
fn rejected_call_id(raw: &[u8]) -> Checked<Value> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Call {
        jsonrpc: String,
        id: Value,
        method: String,
        #[serde(rename = "params")]
        _params: serde::de::IgnoredAny,
    }
    if raw.len() <= 65_536
        && raw.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'{')
        && let Ok(call) = serde_json::from_slice::<Call>(raw)
        && call.jsonrpc == "2.0"
        && call.method == "tools/call"
        && (call.id.is_string()
            || call
                .id
                .as_i64()
                .is_some_and(|id| id.unsigned_abs() <= crate::strict::SAFE))
    {
        return Ok(call.id);
    }
    Err(Diagnostic::new(
        "INVALID_JSON",
        "$",
        "unique request ID",
        "invalid",
    ))
}

pub fn validate(mode: &str, raw: &[u8]) -> Checked<Value> {
    #[cfg(not(target_arch = "wasm32"))]
    if mode == "mcp.rejected_id" {
        return rejected_call_id(raw);
    }
    let mut data = parse(raw)?;
    match mode {
        "document" if data.get("format").is_some() => transport::trace(&data)?,
        "document" | "scenario" => scenario::validate(&data)?,
        "trace" | "/lab/compare" => transport::trace(&data)?,
        mode if mode.starts_with("records/") => records::validate(&mode[8..], &data)?,
        "faults" => check(&data, &scenario::faults(), "$")?,
        "initial" => check(&data, &scenario::initial(), "$")?,
        "stats" => {
            let mut schema = object(&[], &[]);
            extend(&mut schema, "stats");
            schema["required"] = json!(
                schema["properties"]
                    .as_object()
                    .unwrap()
                    .keys()
                    .collect::<Vec<_>>()
            );
            check(&data, &schema, "$")?;
        }
        "scope" => check(&data, &scope(), "$")?,
        "effect" => {
            split(&data, &["action", "input"], &[], "$")?;
            transport::effect(&data, "$")?;
        }
        "command" => {
            split(&data, &["action"], &["input"], "$")?;
            input(&data, catalog(), "$")?;
        }
        mode if mode.starts_with("view.cases/") => {
            let module = crate::Module::named(&mode["view.cases/".len()..]).ok_or_else(|| {
                Diagnostic::new("UNKNOWN_MODULE", "$", "registered module", "string")
            })?;
            let mut example = object(
                &[
                    ("case", id()),
                    ("step", uint(1, 50)),
                    ("scope", scope()),
                    ("grants", list(id(), 0, 48)),
                    ("fields", list(id(), 0, 512)),
                    ("actions", list(string(80), 0, 256)),
                ],
                &[("readOnly", boolean())],
            );
            for field in ["grants", "fields", "actions"] {
                example["properties"][field]["uniqueItems"] = json!(true);
            }
            check(&data, &list(example, 1, 256), "$")?;
            // The permissions are inputs. Check them before any workflow
            // runs. Expected fields and actions remain independent of the
            // implementation, including tests for a not-yet-added field.
            for (i, row) in data.as_array().unwrap().iter().enumerate() {
                for (j, grant) in row["grants"].as_array().unwrap().iter().enumerate() {
                    let path = format!("$[{i}].grants[{j}]");
                    if row["scope"] == "public" {
                        return Err(Diagnostic::new(
                            "NOT_ALLOWED",
                            &path,
                            "no grant in public scope",
                            "string",
                        ));
                    }
                    if !module.grants().contains(&grant.as_str().unwrap()) {
                        return Err(Diagnostic::new(
                            "INVALID_GRANT",
                            &path,
                            "grant declared by this module",
                            "string",
                        ));
                    }
                }
            }
        }
        "view.open" => split(&data, &[], &[], "$")?,
        "stream.send" => return crate::boundary::decode(mode, data),
        "view.send" => {
            split(&data, &["revision", "action", "input"], &["form"], "$")?;
            check(&data["revision"], &string(80), "$.revision")?;
            if let Some(form) = data.get("form") {
                check(form, &boolean(), "$.form")?;
            }
            if data["form"] == true {
                data["input"] = crate::boundary::form(&data["action"], &data["input"], "$")?;
            } else {
                input(&data, catalog(), "$")?;
            }
            data.as_object_mut().unwrap().remove("form");
        }
        "output" => check(&data, &catalog()["outputSchema"], "$")?,
        "json" | "form" | "settings" => return crate::boundary::decode(mode, data),
        _ => transport::request(mode, &data)?,
    }
    Ok(data)
}

pub fn answer(mode: &str, raw: &[u8]) -> Vec<u8> {
    let reply = match validate(mode, raw) {
        Ok(value) => json!({"value":value}),
        Err(diagnostic) => json!({"error":diagnostic}),
    };
    serde_json::to_vec(&reply).expect("validated JSON")
}
