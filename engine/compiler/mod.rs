mod generate;
mod input;
mod schema;
mod source;
#[path = "../src/strict.rs"]
mod strict;
mod version;
mod view;
#[path = "../src/wire.rs"]
mod wire;
use schema::*;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn module_name(id: &str) -> bool {
    id != "all" && id.len() <= 32 && name(id, false) && !id.bytes().any(|c| c.is_ascii_uppercase())
}

fn read(engine: &Path, id: &str) -> Result<Spec> {
    if !module_name(id) {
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
        if !module_name(dep) || dep == id || !seen.insert(dep) {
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
        source::check_file(engine, &file)?;
    }
    version::check(engine, id, data)?;
    let dir = PathBuf::from(format!("features/{id}"));
    source::check(engine, &dir)?;
    if !engine.join(dir).join("mod.rs").is_file() {
        return Err("MISSING_HANDLER mod.rs".into());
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
    Ok(json!({
        "modules":modules, "commands":commands, "phases":phases,
        "profiles":[
            {"id":wire::ACTIVE_ID,"profile":wire::ACTIVE},
            {"id":wire::READ_ONLY_ID,"profile":wire::READ_ONLY}
        ]
    }))
}

fn watch(file: impl AsRef<std::path::Path>) {
    let path = std::path::absolute(file).expect("engine source path");
    println!("cargo:rerun-if-changed={}", path.display());
}

fn selected(engine: &Path, mut ids: Vec<String>) -> Result<Vec<(String, Spec)>> {
    ids.sort();
    if ids.is_empty() {
        return Err("NO_MODULES".into());
    }
    if ids.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err("DUPLICATE_MODULE".into());
    }
    ids.into_iter()
        .map(|id| {
            let spec = read(engine, &id).map_err(|e| format!("features/{id}/contract.json {e}"))?;
            Ok((id, spec))
        })
        .collect()
}

/// Build a consuming application's package. The caller supplies its own
/// CARGO_MANIFEST_DIR. Neither the installed compiler nor the shell selects
/// the source tree. An ordinary Cargo build always requests the entire app.
pub fn build_app(engine: &Path, only: Option<&str>) -> Result<()> {
    if !engine.is_absolute() || !engine.is_dir() {
        return Err("MISSING_ENGINE".into());
    }
    watch("build.rs");
    let out = PathBuf::from(env::var_os("OUT_DIR").ok_or("MISSING_OUT_DIR")?);
    let mut ids = vec![];
    let features = engine.join("features");
    if let Some(one) = only {
        if env::var("PROFILE").as_deref() != Ok("debug")
            && env::var("TARGET").as_deref() != Ok("wasm32-unknown-unknown")
        {
            return Err("RELEASE_REQUIRES_FULL_CONTRACT".into());
        }
        if !name(one, false) {
            return Err("INVALID_MODULE".into());
        }
        // Track new submodules even before rustc sees a mod item.
        watch(features.join(one));
        ids.push(one.to_owned());
    } else {
        // Full catalogues depend on the set of approvals itself, including a
        // first baseline with no corresponding feature. Focused CLI checks
        // track their own baseline through the app input digest.
        let published = engine.join("published");
        watch(if published.is_dir() {
            &published
        } else {
            engine
        });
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
        version::check_modules(engine, &ids)?;
    }
    let specs = selected(engine, ids)?;
    let mut catalog = catalogue(&specs)?;
    let wire_id = version::identity(&catalog);
    println!("cargo:rustc-env=KKWARI_WIRE={wire_id}");
    catalog["wireId"] = json!(wire_id);
    let registry = generate::generate(&engine.to_string_lossy(), &specs);
    fs::write(out.join("registry.rs"), registry.to_string()).unwrap();
    fs::write(out.join("catalog.json"), catalog.to_string()).unwrap();
    Ok(())
}
