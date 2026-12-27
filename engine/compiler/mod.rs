mod generate;
mod input;
mod schema;
mod source;
#[path = "../src/strict.rs"]
mod strict;
mod version;
mod view;
use schema::*;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn read(
    engine: &Path,
    id: &str,
    track: fn(&Path),
    sources: Option<&mut Map<String, Value>>,
) -> Result<Spec> {
    if id == "all"
        || id.len() > 32
        || !name(id, false)
        || id.bytes().any(|c| c.is_ascii_uppercase())
    {
        return Err("INVALID_MODULE expected lowercase letters and digits".into());
    }
    let file = engine.join(format!("features/{id}/contract.json"));
    let bytes = fs::read(&file).map_err(|_| "MISSING_CONTRACT $.contract.json".to_string())?;
    let data = crate::strict::parse(&bytes).map_err(|d| serde_json::to_string(&d).unwrap())?;
    let spec = input::decode(&data)?;
    spec.validate()?;
    view::validate(&spec)?;
    let mut seen = BTreeSet::new();
    for (i, dep) in spec.imports.iter().enumerate() {
        if !name(dep, false)
            || dep.len() > 32
            || dep.bytes().any(|c| c.is_ascii_uppercase())
            || dep == id
            || dep == "all"
            || !seen.insert(dep)
        {
            return Err(format!(
                "INVALID_IMPORT $.imports[{i}] expected a distinct module"
            ));
        }
        let file = PathBuf::from(format!("features/{dep}/rules.rs"));
        if !engine.join(&file).is_file() {
            return Err(format!(
                "MISSING_RULES $.imports[{i}] expected {}",
                file.display()
            ));
        }
        source::check_file(engine, &file, track)?;
    }
    version::check(engine, id, data, track)?;
    let dir = PathBuf::from(format!("features/{id}"));
    source::check(engine, &dir, track)?;
    if !engine.join(dir).join("mod.rs").is_file() {
        return Err("MISSING_HANDLER mod.rs".into());
    }
    if let Some(sources) = sources {
        let text = String::from_utf8(bytes).map_err(|_| "INVALID_JSON")?;
        sources.insert(id.to_owned(), Value::String(text));
    }
    Ok(spec)
}

fn catalogue(specs: &[(String, Spec)]) -> Result<Value> {
    let mut commands = vec![];
    let mut modules = serde_json::Map::new();
    let mut fields = BTreeMap::new();
    let mut unique = BTreeSet::new();
    let mut phases = BTreeSet::new();
    for (id, spec) in specs {
        let path = format!("features/{id}/contract.json");
        for (i, c) in spec.commands.iter().enumerate() {
            if !unique.insert(&c.action) {
                return Err(format!("{path} DUPLICATE_ACTION $.commands[{i}].action"));
            }
            let recover = spec
                .commands
                .iter()
                .find(|r| Some(&r.id) == c.recover.as_ref())
                .map(|r| &r.action);
            let before = spec
                .commands
                .iter()
                .find(|r| Some(&r.id) == c.before.as_ref())
                .map(|r| &r.action);
            commands.push(json!({
                "module":id,"version":spec.version,"action":c.action,"access":c.access,"description":c.description,
                "scopes":c.scopes,"phases":c.from,"recover":recover,"before":before,
                "inputSchema":spec.object(&c.input,false),
                "requestSchema":c.request.as_ref().map(|r|spec.object(r,false)),
            }));
            if let Some(grant) = &c.grant {
                commands.last_mut().unwrap()["grant"] = json!(grant);
            }
            if let Some(query) = &c.query {
                commands.last_mut().unwrap()["query"] = json!(query);
            }
            if let Some(name) = &c.reply {
                commands.last_mut().unwrap()["replySchema"] = spec.object(&spec.types[name], false);
            }
        }
        for (group, map) in [
            ("output", &spec.output),
            ("internal", &spec.internal),
            ("review", &spec.review),
            ("fixture.initial", &spec.fixture.initial),
            ("fixture.stats", &spec.fixture.stats),
        ] {
            for k in map.keys() {
                if let Some(prev) = fields.insert(k, id) {
                    return Err(format!(
                        "{path} DUPLICATE_FIELD $.{group}.{k} also declared in {prev}"
                    ));
                }
            }
        }
        phases.extend(spec.edges.keys());
        modules.insert(
            id.to_owned(),
            json!({
                "version":spec.version,"view":spec.view,"edges":spec.edges,"required":spec.required,
                "output":spec.object(&spec.output,true),
                "internal":spec.object(&spec.internal,true),
                "review":spec.object(&spec.review,true),
                "initial":spec.object(&spec.fixture.initial,true),
                "stats":spec.object(&spec.fixture.stats,true),
                "clock":spec.fixture.clock,
                "compete":spec.commands.iter().filter(|c| spec.fixture.compete.contains(&c.id)).map(|c| &c.action).collect::<Vec<_>>(),
            }),
        );
    }
    Ok(json!({"modules":modules,"commands":commands,"phases":phases}))
}

fn watch(file: impl AsRef<std::path::Path>) {
    let path = std::path::absolute(file).expect("engine source path");
    println!("cargo:rerun-if-changed={}", path.display());
}

fn selected(
    engine: &Path,
    mut ids: Vec<String>,
    track: fn(&Path),
    mut sources: Option<&mut Map<String, Value>>,
) -> Result<Vec<(String, Spec)>> {
    ids.sort();
    if ids.is_empty() {
        return Err("NO_MODULES".into());
    }
    if ids.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err("DUPLICATE_MODULE".into());
    }
    ids.into_iter()
        .map(|id| {
            let spec = read(engine, &id, track, sources.as_deref_mut())
                .map_err(|e| format!("features/{id}/contract.json {e}"))?;
            Ok((id, spec))
        })
        .collect()
}

/// Both Cargo and the UI authoring tool use the same contract parser,
/// version checks, source policy and projection. Only Cargo emits code.
pub fn describe(ids: Vec<String>) -> Result<Value> {
    catalogue(&selected(Path::new(""), ids, |_| {}, None)?)
}

/// Only the local SDK generator needs the exact bytes parsed above.
/// Never put source text into a build catalogue, wire ID or UI description.
pub fn describe_with_sources(ids: Vec<String>) -> Result<Value> {
    let mut sources = Map::new();
    let specs = selected(Path::new(""), ids, |_| {}, Some(&mut sources))?;
    let mut catalog = catalogue(&specs)?;
    catalog["sources"] = Value::Object(sources);
    Ok(catalog)
}

fn setting(name: &str) -> Result<Option<String>> {
    println!("cargo:rerun-if-env-changed=KKWARI_{name}");
    println!("cargo:rerun-if-env-changed=RELAY_{name}");
    let current = env::var_os(format!("KKWARI_{name}"));
    let legacy = env::var_os(format!("RELAY_{name}"));
    if current.is_some() && legacy.is_some() && current != legacy {
        return Err(format!("ENV_CONFLICT KKWARI_{name}"));
    }
    current
        .or(legacy)
        .map(|v| {
            v.into_string()
                .map_err(|_| format!("INVALID_ENV KKWARI_{name}"))
        })
        .transpose()
}

pub fn build() -> Result<()> {
    // The build script may belong to an isolated target under target/kkwari-dev.
    // All inputs, diagnostics and dependency tracking still refer to this tree.
    let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .canonicalize()
        .map_err(|_| "MISSING_ENGINE")?;
    let engine = manifest.parent().ok_or("MISSING_ENGINE")?;
    let only = setting("ONLY")?;
    let requested = setting("PACKAGE")?;
    // In the browser workspace each library is compiled concurrently.
    // The Cargo package, never a shared process variable, selects its rules.
    let package = env::var("CARGO_PKG_NAME").unwrap_or_default();
    let browser = package.strip_prefix("kkwari-browser-");
    let wasm = env::var("TARGET").as_deref() == Ok("wasm32-unknown-unknown");
    if browser.is_some() && (!wasm || only.is_some()) {
        return Err("INVALID_BROWSER_TARGET".into());
    }
    let selected = browser.or(only.as_deref());
    let one_package = wasm && (browser.is_some() || requested.as_deref() == selected);
    emit(engine, selected, one_package)
}

/// Build a consuming application's package. The caller supplies its own
/// CARGO_MANIFEST_DIR. Neither the installed compiler nor the shell selects
/// the source tree. An ordinary Cargo build always requests the entire app.
pub fn build_app(engine: &Path, only: Option<&str>) -> Result<()> {
    if !engine.is_absolute() || !engine.is_dir() {
        return Err("MISSING_ENGINE".into());
    }
    // Cargo treats a missing watched file as perpetually dirty. Track its
    // enclosing directory so a first baseline is noticed on the next build.
    let published = engine.join("published");
    watch(if published.is_dir() {
        &published
    } else {
        engine
    });
    if let Some(id) = only {
        if !name(id, false) {
            return Err("INVALID_MODULE".into());
        }
        // Include new handler submodules even before rustc sees a mod item.
        watch(engine.join("features").join(id));
    }
    let wasm = env::var("TARGET").as_deref() == Ok("wasm32-unknown-unknown");
    emit(engine, only, wasm)
}

fn emit(engine: &Path, only: Option<&str>, one_package: bool) -> Result<()> {
    watch(engine.join("build.rs"));
    let out = PathBuf::from(env::var_os("OUT_DIR").ok_or("MISSING_OUT_DIR")?);
    let mut ids = vec![];
    let features = engine.join("features");
    if let Some(one) = only {
        if env::var("PROFILE").as_deref() != Ok("debug") && !one_package {
            return Err("RELEASE_REQUIRES_FULL_CONTRACT".into());
        }
        if !name(one, false) {
            return Err("INVALID_MODULE".into());
        }
        watch(features.join(one).join("contract.json"));
        ids.push(one.to_owned());
    } else {
        watch(&features);
        for entry in fs::read_dir(&features).map_err(|_| "NO_MODULES")? {
            let entry = entry.map_err(|_| "INVALID_MODULE")?;
            if entry.file_type().map_err(|_| "INVALID_MODULE")?.is_dir()
                && !entry.file_name().to_string_lossy().starts_with('.')
            {
                ids.push(
                    entry
                        .file_name()
                        .into_string()
                        .map_err(|_| "INVALID_MODULE")?,
                );
            }
        }
    }
    let specs = selected(engine, ids, |path| watch(path), None)?;
    let mut catalog = catalogue(&specs)?;
    let wire_id = version::identity(&catalog);
    println!("cargo:rustc-env=KKWARI_WIRE={wire_id}");
    catalog["wireId"] = json!(wire_id);
    let registry = generate::generate(&engine.to_string_lossy(), &specs);
    fs::write(out.join("registry.rs"), registry.to_string()).unwrap();
    fs::write(out.join("catalog.json"), catalog.to_string()).unwrap();
    Ok(())
}
