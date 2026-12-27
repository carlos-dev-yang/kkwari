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
    pub name: &'static str,
    pub list: Option<&'static str>,
    // Each key and whether it is required by its immediate parent.
    pub path: &'static [(&'static str, bool)],
    pub grant: &'static str,
    pub unit: &'static str,
    pub ko: &'static str,
    pub en: &'static str,
}

impl Column {
    fn describe(&self, english: bool) -> Value {
        let label = if english { self.en } else { self.ko };
        json!({"name":self.name,"unit":self.unit,"label":label})
    }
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

// Only the missing segment may be optional. An absent optional parent
// omits its leaf, but a present parent must still contain required children.
fn cell<'a>(mut value: &'a Value, path: &[(&str, bool)]) -> Result<Option<&'a Value>, Rejection> {
    for &(key, required) in path {
        let object = value.as_object().ok_or(Rejection::InvalidOutput)?;
        match object.get(key) {
            Some(next) if !next.is_null() => value = next,
            None if !required => return Ok(None),
            _ => return Err(Rejection::InvalidOutput),
        }
    }
    Ok(Some(value))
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
            let key = col.name;
            if let Some(list) = col.list {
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
                    if let Some(v) = cell(value, col.path)? {
                        item.insert(key.to_owned(), v.clone());
                    }
                }
            } else {
                let Some(cell) = cell(data, col.path)? else {
                    continue;
                };
                shared.insert(key.to_owned(), cell.clone());
            }
            columns.push(col.describe(self.english));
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
                .filter(|col| col.list == Some(group.path))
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
                for col in &visible {
                    if let Some(v) = cell(value, col.path)? {
                        cells.insert(col.name.to_owned(), v.clone());
                    }
                }
                rows.push(Value::Object(cells));
            }
            let members: Vec<_> = visible.iter().map(|c| c.describe(self.english)).collect();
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
        Ok(json!({"protocol":crate::wire::VIEW,"columns":columns,"rows":items,"busy":pending}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_absent_parent_only_excuses_required_cells_when_the_parent_is_optional() {
        let path = &[("note", false), ("title", true)];
        assert_eq!(cell(&json!({}), path), Ok(None));
        assert_eq!(
            cell(&json!({"note":{"title":"one"}}), path),
            Ok(Some(&json!("one")))
        );
        for invalid in [
            json!({"note":{}}),
            json!({"note":null}),
            json!({"note":{"title":null}}),
        ] {
            assert_eq!(cell(&invalid, path), Err(Rejection::InvalidOutput));
        }
        let path = &[("entry", true), ("note", false)];
        assert_eq!(cell(&json!({"entry":{}}), path), Ok(None));
        assert_eq!(cell(&json!({}), path), Err(Rejection::InvalidOutput));
    }
}
