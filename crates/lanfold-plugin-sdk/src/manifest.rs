//! `manifest.toml`: what a plugin is and what it asks for. Parsed and checked here so the
//! host never acts on a manifest that was not validated.

use serde::{Deserialize, Serialize};

/// The protocol version this SDK speaks.
pub const PLUGIN_API: &str = "1";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub plugin_api: String,
    /// Range of core versions this plugin works with, shown to the user; the host checks it.
    #[serde(default)]
    pub lanfold: String,
    pub publisher: String,
    pub license: String,
    #[serde(default)]
    pub requires: Requires,
    #[serde(default)]
    pub permissions: Permissions,
    pub ui: Option<Ui>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Requires {
    #[serde(default)]
    pub plugins: Vec<String>,
    #[serde(default)]
    pub system_packages: Vec<String>,
    #[serde(default)]
    pub backends: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Permissions {
    /// Hosts the plugin may reach (`example.com`, `*.example.com`). Empty: no network.
    #[serde(default)]
    pub net_egress: Vec<String>,
    #[serde(default)]
    pub read: Vec<String>,
    #[serde(default)]
    pub write: Vec<String>,
    #[serde(default)]
    pub notify: bool,
    /// `own` gives the plugin a data directory of its own; `none` gives it nothing.
    #[serde(default = "own")]
    pub storage: String,
}

impl Default for Permissions {
    /// What a manifest without a `[permissions]` table asks for: nothing, but its own data directory.
    fn default() -> Self {
        Self {
            net_egress: Vec::new(),
            read: Vec::new(),
            write: Vec::new(),
            notify: false,
            storage: own(),
        }
    }
}

fn own() -> String {
    "own".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ui {
    pub menu: Menu,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Menu {
    pub group: String,
    pub label_key: String,
    #[serde(default)]
    pub icon: String,
}

fn is_id(s: &str) -> bool {
    (1..=32).contains(&s.len())
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn is_version(s: &str) -> bool {
    let core = s.split(['-', '+']).next().unwrap_or("");
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

fn is_host_pattern(s: &str) -> bool {
    let h = s.strip_prefix("*.").unwrap_or(s);
    !h.is_empty()
        && h.len() <= 253
        && h.split('.').all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

impl Manifest {
    pub fn parse(text: &str) -> Result<Self, String> {
        let m: Self = toml::from_str(text).map_err(|e| format!("manifest.toml: {e}"))?;
        m.validate()?;
        Ok(m)
    }

    pub fn validate(&self) -> Result<(), String> {
        if !is_id(&self.id) {
            return Err(format!(
                "id {:?} must be 1 to 32 characters of a-z, 0-9 and -, starting with a letter",
                self.id
            ));
        }
        if !is_version(&self.version) {
            return Err(format!("version {:?} must look like 1.2.3", self.version));
        }
        if self.plugin_api != crate::PLUGIN_API {
            return Err(format!(
                "plugin_api {:?} is not supported (this host speaks {:?})",
                self.plugin_api,
                crate::PLUGIN_API
            ));
        }
        if self.name.trim().is_empty()
            || self.publisher.trim().is_empty()
            || self.license.trim().is_empty()
        {
            return Err("name, publisher and license are required".into());
        }
        if let Some(bad) = self
            .permissions
            .net_egress
            .iter()
            .find(|h| !is_host_pattern(h))
        {
            return Err(format!("net_egress entry {bad:?} is not a host name"));
        }
        if !matches!(self.permissions.storage.as_str(), "own" | "none") {
            return Err("storage must be \"own\" or \"none\"".into());
        }
        if let Some(bad) = self.requires.plugins.iter().find(|p| !is_id(p)) {
            return Err(format!("requires.plugins entry {bad:?} is not a plugin id"));
        }
        Ok(())
    }

    /// The executable inside the package: `bin/lanfold-plugin-<id>`.
    pub fn binary_name(&self) -> String {
        format!("lanfold-plugin-{}", self.id)
    }

    /// Whether `host` is allowed by `net_egress`.
    pub fn may_reach(&self, host: &str) -> bool {
        self.permissions
            .net_egress
            .iter()
            .any(|p| match p.strip_prefix("*.") {
                Some(suffix) => {
                    host.len() > suffix.len()
                        && host.ends_with(suffix)
                        && host[..host.len() - suffix.len()].ends_with('.')
                }
                None => p == host,
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OK: &str = r#"
id = "captive-portal"
name = "Captive portal auto-login"
version = "0.1.0"
plugin_api = "1"
lanfold = ">=0.0, <0.1"
publisher = "lanfold"
license = "MIT OR Apache-2.0"
[permissions]
net_egress = ["connectivitycheck.gstatic.com", "*.example.com"]
storage = "own"
[ui]
menu = { group = "plugins", label_key = "captive.menu", icon = "wifi" }
"#;

    #[test]
    fn parses_a_good_manifest() {
        let m = Manifest::parse(OK).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(m.binary_name(), "lanfold-plugin-captive-portal");
        assert!(m.may_reach("connectivitycheck.gstatic.com"));
        assert!(m.may_reach("login.example.com"));
        assert!(
            !m.may_reach("example.com"),
            "a wildcard needs a label in front"
        );
        assert!(!m.may_reach("evilexample.com"));
    }

    #[test]
    fn a_manifest_without_permissions_asks_for_nothing_but_storage() {
        let m = Manifest::parse("id = \"x\"\nname = \"X\"\nversion = \"1.0.0\"\nplugin_api = \"1\"\npublisher = \"p\"\nlicense = \"MIT\"\n")
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(m.permissions, Permissions::default());
        assert!(!m.may_reach("example.com"));
    }

    #[test]
    fn refuses_bad_manifests() {
        let bad = |from: &str, to: &str| Manifest::parse(&OK.replace(from, to)).is_err();
        assert!(bad("id = \"captive-portal\"", "id = \"Captive Portal\""));
        assert!(bad("version = \"0.1.0\"", "version = \"1\""));
        assert!(bad("plugin_api = \"1\"", "plugin_api = \"2\""));
        assert!(bad("\"*.example.com\"", "\"http://x\""));
        assert!(bad("storage = \"own\"", "storage = \"everything\""));
        assert!(Manifest::parse("id = 3").is_err());
    }
}
