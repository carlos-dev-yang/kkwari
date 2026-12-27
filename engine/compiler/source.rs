//! A guardrail against accidental ambient inputs in a workflow. This lint
//! is not a sandbox for untrusted Rust. Cargo still compiles trusted source.
use proc_macro2::{TokenStream, TokenTree};
use std::{fs, path::Path};

fn inspect(tokens: TokenStream, file: &Path) -> Result<(), String> {
    let mut previous = String::new();
    let rule = file.file_name().is_some_and(|name| name == "rules.rs");
    for token in tokens {
        match &token {
            TokenTree::Punct(mark)
                if mark.as_char() == '!'
                    && matches!(previous.as_str(), "env" | "print" | "eprint") =>
            {
                return Err(format!(
                    "AMBIENT_INPUT {}:{} disallowed {previous} macro",
                    file.display(),
                    mark.span().start().line
                ));
            }
            TokenTree::Group(g) => {
                // Modules may use their own ordinary Rust submodules, but an
                // alternate source path would bypass Cargo's dependency list.
                if previous == "#"
                    && matches!(g.stream().into_iter().next(), Some(TokenTree::Ident(name)) if name == "path")
                {
                    return Err(format!(
                        "RULE_BOUNDARY {}:{} declare imports in contract.json",
                        file.display(),
                        g.span().start().line
                    ));
                }
                inspect(g.stream(), file)?
            }
            TokenTree::Ident(id) => {
                let word = id.to_string();
                let name = word.strip_prefix("r#").unwrap_or(&word);
                // Exported rules are leaf functions and types, compiled once.
                // An importing feature never inherits another workflow's state.
                if name == "shared_rules" || (rule && matches!(name, "super" | "mod")) {
                    return Err(format!(
                        "RULE_BOUNDARY {}:{} disallowed {name} in feature source",
                        file.display(),
                        id.span().start().line
                    ));
                }
                if matches!(
                    name,
                    "std"
                        | "extern"
                        | "unsafe"
                        | "crate"
                        | "target_arch"
                        | "target_os"
                        | "target_family"
                        | "thread_local"
                        | "include"
                        | "include_str"
                        | "include_bytes"
                        | "option_env"
                        | "println"
                        | "eprintln"
                        | "dbg"
                ) || (name == "static" && previous != "'")
                {
                    return Err(format!(
                        "AMBIENT_INPUT {}:{} disallowed {name}, supply an explicit event or host effect",
                        file.display(),
                        id.span().start().line
                    ));
                }
            }
            _ => (),
        }
        previous = token.to_string();
    }
    Ok(())
}

pub fn check_file(engine: &Path, path: &Path, track: fn(&Path)) -> Result<(), String> {
    let file = engine.join(path);
    track(&file);
    let code =
        fs::read_to_string(file).map_err(|_| format!("INVALID_SOURCE {}", path.display()))?;
    // Let rustc report syntax errors with its precise source spans.
    if let Ok(tokens) = code.parse::<TokenStream>() {
        inspect(tokens, path)?
    }
    Ok(())
}

pub fn check(engine: &Path, dir: &Path, track: fn(&Path)) -> Result<(), String> {
    for entry in fs::read_dir(engine.join(dir)).map_err(|_| "MISSING_MODULE")? {
        let entry = entry.map_err(|_| "INVALID_SOURCE")?;
        let path = dir.join(entry.file_name());
        if entry.file_type().map_err(|_| "INVALID_SOURCE")?.is_dir() {
            check(engine, &path, track)?;
            continue;
        }
        if path.extension().and_then(|x| x.to_str()) != Some("rs") {
            continue;
        }
        check_file(engine, &path, track)?;
    }
    Ok(())
}
