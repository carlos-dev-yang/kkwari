//! The host binds one authenticated workflow, an explicit purpose-specific
//! grant set and a language. Neither grants nor paths are command inputs.
use crate::{Module, Rejection, Rule, Scope};
use serde_json::{Map, Value, json};

pub(crate) struct Group {
    pub path: &'static str,
    pub ko: &'static str,
    pub en: &'static str,
}

pub(crate) struct Column {
    pub path: &'static str,
    pub grant: &'static str,
    pub unit: &'static str,
    pub ko: &'static str,
    pub en: &'static str,
}

#[derive(Debug, Clone)]
pub(crate) struct Binding {
    owner: Module,
    grants: Vec<String>,
    english: bool,
    pub revision: u32,
}

fn get<'a>(mut value: &'a Value, path: &str) -> Option<&'a Value> {
    for key in path.split('.') {
        value = value.get(key)?;
    }
    Some(value)
}

impl Binding {
    pub fn new(
        module: &str,
        scope: Scope,
        grants: Vec<String>,
        lang: &str,
    ) -> Result<Self, Rejection> {
        let owner = Module::named(module).ok_or(Rejection::InvalidInput)?;
        if grants
            .iter()
            .enumerate()
            .any(|(i, g)| !owner.grants().contains(&g.as_str()) || grants[..i].contains(g))
        {
            return Err(Rejection::InvalidInput);
        }
        if scope == Scope::Public && !grants.is_empty() {
            return Err(Rejection::NotAllowed);
        }
        Ok(Self {
            owner,
            grants,
            revision: 0,
            english: match lang {
                "ko" => false,
                "en" => true,
                _ => return Err(Rejection::InvalidInput),
            },
        })
    }

    pub fn observe(&mut self, source: &str, revision: u32) -> Result<(), Rejection> {
        if revision == 0 {
            return Err(Rejection::InvalidInput);
        }
        if self.owner.watch() != Some(source) {
            return Err(Rejection::NotAllowed);
        }
        self.revision = self.revision.max(revision);
        Ok(())
    }

    fn has(&self, grant: &str) -> bool {
        grant == "public" || self.grants.iter().any(|key| key == grant)
    }

    pub fn commands(&self) -> &'static [crate::Action] {
        self.owner.commands()
    }

    pub fn permits(&self, rule: &Rule) -> bool {
        self.owner == rule.owner && self.has(rule.grant)
    }

    // Select individual scalar leaves, including inside a list. Never emit a
    // parent record or infer list length from an inaccessible child.
    pub fn project(&self, data: &Value, pending: bool, revoked: bool) -> Result<Value, Rejection> {
        let mut columns = Vec::new();
        let mut shared = Map::new();
        let mut items: Vec<Map<String, Value>> = vec![];
        for col in self
            .owner
            .columns()
            .iter()
            .filter(|c| !revoked && self.has(c.grant))
        {
            let key = col.path.rsplit('.').next().unwrap();
            if let Some((list, leaf)) = col.path.split_once("[].") {
                if !self.owner.groups().is_empty() {
                    continue;
                }
                let Some(values) = get(data, list).and_then(Value::as_array) else {
                    continue;
                };
                if values.is_empty() {
                    continue;
                }
                items.resize_with(values.len(), Map::new);
                for (item, value) in items.iter_mut().zip(values) {
                    let cell = get(value, leaf).ok_or(Rejection::InvalidOutput)?;
                    item.insert(key.to_owned(), cell.clone());
                }
            } else {
                let Some(cell) = get(data, col.path) else {
                    continue;
                };
                shared.insert(key.to_owned(), cell.clone());
            }
            columns.push(
                json!({"name":key,"unit":col.unit,"label":if self.english {col.en} else {col.ko}}),
            );
        }
        // A projection may contain several unrelated lists. Keep each in its
        // own named cell of the same immutable row, with independent grants.
        // Never zip lists, repeat totals or expose the length of a hidden list.
        for group in self.owner.groups() {
            let visible: Vec<_> = self
                .owner
                .columns()
                .iter()
                .filter(|col| !revoked && self.has(col.grant))
                .filter_map(|col| {
                    let (path, leaf) = col.path.split_once("[].")?;
                    (path == group.path).then_some((col, leaf, leaf.rsplit('.').next().unwrap()))
                })
                .collect();
            if visible.is_empty() {
                continue;
            }
            let Some(values) = get(data, group.path).and_then(Value::as_array) else {
                continue;
            };
            let name = group.path.rsplit('.').next().unwrap();
            let mut rows = Vec::with_capacity(values.len());
            for value in values {
                let mut cells = Map::new();
                for &(_, leaf, key) in &visible {
                    let cell = get(value, leaf).ok_or(Rejection::InvalidOutput)?;
                    cells.insert(key.to_owned(), cell.clone());
                }
                rows.push(Value::Object(cells));
            }
            let members: Vec<_>=visible.iter().map(|(c,_,key)|json!({"name":key,"label":if self.english{c.en}else{c.ko},"unit":c.unit})).collect();
            shared.insert(name.to_owned(), Value::Array(rows));
            columns.push(json!({"name":name,"label":if self.english{group.en}else{group.ko},"unit":"rows","columns":members}));
        }
        if items.is_empty() {
            if !shared.is_empty() {
                items.push(shared);
            }
        } else {
            for item in &mut items {
                item.extend(shared.clone())
            }
        }
        Ok(json!({"protocol":"relay.view/1","columns":columns,"rows":items,"busy":pending}))
    }
}
