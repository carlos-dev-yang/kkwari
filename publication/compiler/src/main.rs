//! Offline preflight. No renderer, backend credentials or I/O from a command.
//! All files and all input cases must pass before the host starts any reads.
mod policy;
use kkwari_engine::guard::shape::{check, choice, id, list, object, split, string, uint};
use kkwari_engine::strict::{Checked, Diagnostic, parse};
use serde_json::{Map, Value, json};
use std::{collections::BTreeSet, fs, path::Path};

type Entries = Map<String, Value>;

fn problem(code: &'static str, at: &str, expected: &str) -> Diagnostic {
    Diagnostic::new(code, at, expected, "invalid")
}

fn load(file: &Path, at: &str) -> Checked<Value> {
    let fail = || problem("INVALID_FILE", at, "regular JSON file <= 524288 bytes");
    let info = file.symlink_metadata().map_err(|_| fail())?;
    if !info.is_file() || info.len() > 524288 {
        return Err(fail());
    }
    parse(&fs::read(file).map_err(|_| fail())?).map_err(|mut e| {
        e.path = format!("{at}{}", &e.path[1..]);
        e
    })
}

fn slug(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !s.ends_with('-')
        && !s.contains("--")
}

fn entries(dir: &Path, name: &str) -> Checked<Entries> {
    let at = format!("$.{name}");
    let fail = || problem("INVALID_FILE", &at, "up to 4096 named JSON files");
    let mut out = Entries::new();
    let folder = dir.join(name);
    if !folder.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(fail());
    }
    let mut files = vec![];
    for entry in fs::read_dir(folder).map_err(|_| fail())? {
        let file = entry.map_err(|_| fail())?.path();
        if file.file_name().and_then(|s| s.to_str()) == Some(".DS_Store") {
            continue;
        }
        files.push(file);
        if files.len() > 4096 {
            return Err(fail());
        }
    }
    files.sort();
    for file in files {
        let key = file
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_suffix(".json"))
            .filter(|key| slug(key))
            .ok_or_else(fail)?;
        out.insert(key.into(), load(&file, &format!("{at}.{key}"))?);
    }
    Ok(out)
}

fn route(path: &str, at: &str, claimed: &mut BTreeSet<String>) -> Checked<()> {
    if path != "/" {
        let segments = path.strip_prefix('/').and_then(|p| p.strip_suffix('/'));
        if path.len() > 256
            || path == "/en/current/"
            || !segments.is_some_and(|s| s.split('/').all(slug))
            || matches!(
                path.split('/').nth(1),
                Some("assets" | "current" | "studio" | "lab" | "api" | "schema")
            )
        {
            return Err(problem(
                "INVALID_ROUTE",
                at,
                "absolute /lower-case/ directory path outside reserved routes",
            ));
        }
    }
    if !claimed.insert(path.to_string()) {
        return Err(problem("DUPLICATE_ROUTE", at, "unique canonical path"));
    }
    Ok(())
}

fn plain(value: &Value, at: &str) -> Checked<()> {
    let s = value.as_str().unwrap();
    if s.trim() != s
        || s.is_empty()
        || s.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return Err(problem(
            "INVALID_TEXT",
            at,
            "trimmed plain text without control characters",
        ));
    }
    Ok(())
}

fn site_shape() -> Value {
    object(
        &[
            ("version", uint(1, 1)),
            ("home", id()),
            ("live", list(id(), 0, 2)),
            (
                "imageAlt",
                object(&[("ko", string(240)), ("en", string(240))], &[]),
            ),
            (
                "moved",
                list(object(&[("from", string(256)), ("to", id())], &[]), 0, 1024),
            ),
            ("gone", list(string(256), 0, 1024)),
        ],
        &[],
    )
}

fn page_shape() -> Value {
    let mut links = list(id(), 0, 128);
    links["uniqueItems"] = json!(true);
    object(
        &[
            ("version", uint(1, 1)),
            ("lang", choice(&["ko", "en"])),
            ("path", string(256)),
            ("summary", string(320)),
            ("paragraphs", list(string(2048), 0, 32)),
            ("links", links.clone()),
            ("translations", links),
        ],
        &[
            ("title", string(160)),
            ("read", id()),
            ("questions", list(string(180), 2, 5)),
        ],
    )
}

fn plan(dir: &Path) -> Checked<Value> {
    let site = load(&dir.join("site.json"), "$.site")?;
    check(&site, &site_shape(), "$.site")?;
    let catalog = kkwari_engine::describe();
    for lang in ["ko", "en"] {
        plain(&site["imageAlt"][lang], &format!("$.site.imageAlt.{lang}"))?;
    }
    let mut reads = entries(dir, "reads")?;
    for (key, read) in &mut reads {
        policy::compile(read, &format!("$.reads.{key}"), &catalog)?;
    }
    let pages = entries(dir, "pages")?;
    let home = site["home"].as_str().unwrap();
    let mut routes = BTreeSet::new();
    let mut sources = BTreeSet::new();
    let page_schema = page_shape();
    for (key, page) in &pages {
        let at = format!("$.pages.{key}");
        check(page, &page_schema, &at)?;
        if let Some(questions) = page["questions"].as_array() {
            for (i, q) in questions.iter().enumerate() {
                plain(q, &format!("{at}.questions[{i}]"))?;
                if questions[..i].contains(q) {
                    return Err(problem(
                        "DUPLICATE_ITEM",
                        &format!("{at}.questions[{i}]"),
                        "distinct search question",
                    ));
                }
            }
        }
        route(
            page["path"].as_str().unwrap(),
            &format!("{at}.path"),
            &mut routes,
        )?;
        let mut dynamic = false;
        if let Some(source) = page["read"].as_str() {
            let read = reads
                .get(source)
                .ok_or_else(|| problem("UNKNOWN_READ", &format!("{at}.read"), "declared read"))?;
            sources.insert(source);
            dynamic = read.get("heading").is_some();
        }
        if dynamic == page.get("title").is_some() {
            return Err(problem(
                "TITLE_SOURCE",
                &format!("{at}.title"),
                if dynamic {
                    "only the source heading"
                } else {
                    "editorial title"
                },
            ));
        }
        if !dynamic {
            plain(&page["title"], &format!("{at}.title"))?;
        }
        plain(&page["summary"], &format!("{at}.summary"))?;
        for (i, p) in page["paragraphs"].as_array().unwrap().iter().enumerate() {
            plain(p, &format!("{at}.paragraphs[{i}]"))?;
        }
    }
    if !pages.get(home).is_some_and(|p| p["path"] == "/") {
        return Err(problem("INVALID_HOME", "$.site.home", "page with path /"));
    }
    for (key, page) in &pages {
        for field in ["links", "translations"] {
            for (i, dest) in page[field].as_array().unwrap().iter().enumerate() {
                let at = format!("$.pages.{key}.{field}[{i}]");
                let id = dest.as_str().unwrap();
                let other = pages
                    .get(id)
                    .filter(|_| id != key)
                    .ok_or_else(|| problem("BROKEN_LINK", &at, "another page"))?;
                if field == "translations"
                    && (page["lang"] == other["lang"]
                        || page["read"] != other["read"]
                        || other["translations"] != json!([key])
                        || page["translations"].as_array().unwrap().len() != 1)
                {
                    return Err(problem(
                        "INVALID_TRANSLATION",
                        &at,
                        "reciprocal ko/en pair sharing the same read",
                    ));
                }
            }
        }
    }
    let mut live = BTreeSet::new();
    for (i, key) in site["live"].as_array().unwrap().iter().enumerate() {
        let err = || {
            problem(
                "INVALID_LIVE_BINDING",
                &format!("$.site.live[{i}]"),
                "one estimate page per language with quantities and total",
            )
        };
        let page = pages.get(key.as_str().unwrap()).ok_or_else(err)?;
        let read = page["read"]
            .as_str()
            .and_then(|id| reads.get(id))
            .ok_or_else(err)?;
        if !live.insert(page["lang"].as_str().unwrap())
            || read["live"] != true
            || !["copies", "inks", "totalKrw"]
                .iter()
                .all(|name| read["fields"].as_array().unwrap().contains(&json!(name)))
        {
            return Err(err());
        }
    }
    let mut pending = vec![home];
    let mut seen = BTreeSet::new();
    while let Some(key) = pending.pop() {
        if seen.insert(key) {
            for field in ["links", "translations"] {
                pending.extend(
                    pages[key][field]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|v| v.as_str().unwrap()),
                );
            }
        }
    }
    for key in pages.keys() {
        if !seen.contains(key.as_str()) {
            return Err(problem(
                "UNREACHABLE",
                &format!("$.pages.{key}"),
                "reachable from home",
            ));
        }
    }
    for key in reads.keys() {
        if !sources.contains(key.as_str()) {
            return Err(problem(
                "UNUSED_READ",
                &format!("$.reads.{key}"),
                "selected by a page",
            ));
        }
    }
    for (i, entry) in site["moved"].as_array().unwrap().iter().enumerate() {
        route(
            entry["from"].as_str().unwrap(),
            &format!("$.site.moved[{i}].from"),
            &mut routes,
        )?;
        if !pages.contains_key(entry["to"].as_str().unwrap()) {
            return Err(problem(
                "BROKEN_LINK",
                &format!("$.site.moved[{i}].to"),
                "canonical page",
            ));
        }
    }
    for (i, gone) in site["gone"].as_array().unwrap().iter().enumerate() {
        route(
            gone.as_str().unwrap(),
            &format!("$.site.gone[{i}]"),
            &mut routes,
        )?;
    }
    Ok(json!({"site":site,"reads":reads,"pages":pages,"wireId":catalog["wireId"]}))
}

fn main() {
    let dir = std::env::args_os()
        .nth(1)
        .unwrap_or_else(|| "publication".into());
    if dir == "--describe" {
        let catalog = kkwari_engine::describe();
        let description = json!({
          "protocol":"relay.document/1",
          "site":site_shape(),
          "page":page_shape(),
          "reads":policy::describe(&catalog)
        });
        println!("{}", json!({"ok":true,"description":description}));
        return;
    }
    match plan(Path::new(&dir)) {
        Ok(plan) => println!("{}", json!({"ok":true,"plan":plan})),
        Err(e) => {
            println!("{}", json!({"ok":false,"error":e}));
            std::process::exit(1)
        }
    }
}
