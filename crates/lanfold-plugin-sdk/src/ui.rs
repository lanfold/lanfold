//! The declarative page a plugin describes with `plugin.ui` (schema version 1). The panel
//! draws it with its own components, so a plugin ships no JavaScript and looks like the rest.
//! Every visible text is a key (`label_key`) into the plugin's own `i18n/<lang>.json`,
//! fetched with `plugin.i18n` (`{"lang": "en"}`).
//!
//! Three kinds of section:
//! - `status`: shows the fields of what `method` returns (read-only, refreshed now and then);
//! - `form`: loads with `get`, edits a draft, saves the whole draft with `set`;
//! - `action`: a button that calls `method` and then reloads the page.
//!
//! By convention `status`, `*.get`, `plugin.ui` and `plugin.i18n` only read; everything else
//! needs the right to change the network.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const UI_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ui {
    pub version: u32,
    pub sections: Vec<Section>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Section {
    Status {
        title_key: String,
        method: String,
        fields: Vec<StatusField>,
    },
    Form {
        title_key: String,
        get: String,
        set: String,
        fields: Vec<Field>,
    },
    Action {
        label_key: String,
        method: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Format {
    Text,
    /// A short state word, drawn as a badge. Its text is the key `<label_key>.<value>` in the i18n file.
    Badge,
    /// Seconds since the epoch; `0` means never.
    Time,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatusField {
    pub key: String,
    pub label_key: String,
    pub format: Format,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Field {
    pub key: String,
    pub label_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint_key: Option<String>,
    #[serde(flatten)]
    pub kind: FieldKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FieldKind {
    Switch,
    Text {
        /// Write-only when this sibling key of the same object is `true`: drawn as a password
        /// box, never filled in, and left empty to keep what is stored (`value_set` says it is).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        secret_if: Option<String>,
    },
    Number {
        min: i64,
        max: i64,
    },
    Select {
        options: Vec<Choice>,
    },
    /// A list of objects. `title` is the key of the member shown as each item's heading.
    List {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        add_label_key: String,
        /// What a new item starts as.
        default: Value,
        fields: Vec<Field>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choice {
    pub value: String,
    pub label_key: String,
}

impl Ui {
    /// Rejects a schema the panel could not draw, so a plugin finds out in its own tests.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != UI_VERSION {
            return Err(format!("ui version {} is not supported", self.version));
        }
        fn walk(fs: &[Field], depth: u8) -> Result<(), String> {
            if depth > 3 {
                return Err("lists nest at most 3 deep".into());
            }
            for f in fs {
                if f.key.is_empty() || f.label_key.is_empty() {
                    return Err("every field needs a key and a label_key".into());
                }
                match &f.kind {
                    FieldKind::List {
                        default,
                        fields: inner,
                        ..
                    } => {
                        if !default.is_object() {
                            return Err(format!(
                                "{}: a list item's default must be an object",
                                f.key
                            ));
                        }
                        walk(inner, depth + 1)?;
                    }
                    FieldKind::Select { options } if options.is_empty() => {
                        return Err(format!("{}: a select needs options", f.key));
                    }
                    FieldKind::Number { min, max } if min > max => {
                        return Err(format!("{}: min is above max", f.key));
                    }
                    _ => {}
                }
            }
            Ok(())
        }
        for s in &self.sections {
            if let Section::Form { fields: fs, .. } = s {
                walk(fs, 0)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_schema_round_trips_and_validates() {
        let ui = Ui {
            version: 1,
            sections: vec![
                Section::Status {
                    title_key: "t".into(),
                    method: "status".into(),
                    fields: vec![StatusField {
                        key: "state".into(),
                        label_key: "l".into(),
                        format: Format::Badge,
                    }],
                },
                Section::Form {
                    title_key: "t".into(),
                    get: "config.get".into(),
                    set: "config.set".into(),
                    fields: vec![Field {
                        key: "profiles".into(),
                        label_key: "p".into(),
                        hint_key: None,
                        kind: FieldKind::List {
                            title: Some("name".into()),
                            add_label_key: "add".into(),
                            default: json!({"name": ""}),
                            fields: vec![Field {
                                key: "pass".into(),
                                label_key: "x".into(),
                                hint_key: None,
                                kind: FieldKind::Text {
                                    secret_if: Some("secret".into()),
                                },
                            }],
                        },
                    }],
                },
                Section::Action {
                    label_key: "go".into(),
                    method: "login.now".into(),
                },
            ],
        };
        assert_eq!(ui.validate(), Ok(()));
        let text = serde_json::to_string(&ui).unwrap_or_default();
        assert!(
            text.contains("\"kind\":\"form\"") && text.contains("\"type\":\"list\""),
            "{text}"
        );
        assert_eq!(serde_json::from_str::<Ui>(&text).ok(), Some(ui));
    }

    #[test]
    fn refuses_what_the_panel_cannot_draw() {
        let bad = |kind: Value| {
            let ui: Ui = serde_json::from_value(json!({"version": 1, "sections": [{"kind": "form", "title_key": "t", "get": "g", "set": "s",
                "fields": [{"key": "k", "label_key": "l", "type": kind["type"], "options": kind["options"], "min": kind["min"], "max": kind["max"], "add_label_key": "a", "default": kind["default"], "fields": []}]}]}))
                .unwrap_or_else(|e| panic!("{e}"));
            ui.validate().is_err()
        };
        assert!(bad(json!({"type": "select", "options": []})));
        assert!(bad(json!({"type": "number", "min": 5, "max": 1})));
        assert!(bad(json!({"type": "list", "default": 3})));
    }
}
