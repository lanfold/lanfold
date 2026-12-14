//! The desired-state store: one TOML file per category under the state
//! directory, a `pending/` copy for changes not applied yet, `history/` for
//! the versions that came before, and `inflight/` for the snapshots of an apply
//! that is still waiting for confirmation (so a crash can still roll back).
//!
//! ```text
//! state/firewall.toml            current (schema_version, version, saved_at_ms, [data])
//! state/pending/firewall.toml    saved, not applied
//! state/history/firewall.3.toml  previous versions, newest 10 kept
//! state/inflight/meta.json       an unconfirmed apply
//! state/inflight/firewall.snap   what to restore
//! ```

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const SCHEMA_VERSION: u32 = 1;
const KEEP_HISTORY: u32 = 10;

#[derive(Debug, Serialize, Deserialize)]
struct Envelope {
    schema_version: u32,
    version: u32,
    saved_at_ms: u64,
    data: toml::Value,
}

/// An apply waiting for confirmation, as written to disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InflightMeta {
    pub id: String,
    /// Categories in the order they were applied.
    pub categories: Vec<String>,
    pub started_ms: u64,
}

#[derive(Debug, Clone)]
pub struct StateStore {
    dir: PathBuf,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0))
}

/// Categories become file names: refuse anything that could leave the directory.
fn check_category(category: &str) -> io::Result<()> {
    let ok = !category.is_empty()
        && category.len() <= 64
        && category
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
    if ok {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("invalid category name {category:?}"),
        ))
    }
}

fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    std::fs::rename(&tmp, path)
}

/// TOML has no null: a missing key reads back as `None` through
/// `#[serde(default)]`, so object members that are null are dropped. A null in
/// an array has no such reading and stays an error.
fn without_null_members(v: &Value) -> Value {
    match v {
        Value::Object(m) => Value::Object(
            m.iter()
                .filter(|(_, x)| !x.is_null())
                .map(|(k, x)| (k.clone(), without_null_members(x)))
                .collect(),
        ),
        Value::Array(a) => Value::Array(a.iter().map(without_null_members).collect()),
        other => other.clone(),
    }
}

fn to_toml(v: &Value) -> io::Result<toml::Value> {
    toml::Value::try_from(without_null_members(v)).map_err(|e| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("not representable as TOML: {e}"),
        )
    })
}

fn envelope_text(version: u32, data: &Value) -> io::Result<String> {
    let env = Envelope {
        schema_version: SCHEMA_VERSION,
        version,
        saved_at_ms: now_ms(),
        data: to_toml(data)?,
    };
    toml::to_string_pretty(&env).map_err(io::Error::other)
}

fn read_envelope(path: &Path) -> io::Result<Option<Envelope>> {
    match std::fs::read_to_string(path) {
        Ok(s) => {
            let env: Envelope =
                toml::from_str(&s).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
            if env.schema_version > SCHEMA_VERSION {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("{} was written by a newer Lanfold", path.display()),
                ));
            }
            Ok(Some(env))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn data_of(env: Envelope) -> io::Result<Value> {
    serde_json::to_value(env.data).map_err(io::Error::other)
}

impl StateStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    fn current_path(&self, c: &str) -> PathBuf {
        self.dir.join(format!("{c}.toml"))
    }

    fn pending_path(&self, c: &str) -> PathBuf {
        self.dir.join("pending").join(format!("{c}.toml"))
    }

    fn inflight_dir(&self) -> PathBuf {
        self.dir.join("inflight")
    }

    /// The applied desired state of a category, if any.
    pub fn current(&self, category: &str) -> io::Result<Option<Value>> {
        check_category(category)?;
        read_envelope(&self.current_path(category))?
            .map(data_of)
            .transpose()
    }

    /// Version number of the applied state (0 = never applied).
    pub fn version(&self, category: &str) -> io::Result<u32> {
        check_category(category)?;
        Ok(read_envelope(&self.current_path(category))?.map_or(0, |e| e.version))
    }

    /// Saved-but-not-applied changes, by category.
    pub fn pending(&self) -> io::Result<BTreeMap<String, Value>> {
        let mut out = BTreeMap::new();
        let Ok(rd) = std::fs::read_dir(self.dir.join("pending")) else {
            return Ok(out);
        };
        for entry in rd.flatten() {
            let path = entry.path();
            let (Some(stem), Some("toml")) = (
                path.file_stem().and_then(|s| s.to_str()),
                path.extension().and_then(|s| s.to_str()),
            ) else {
                continue;
            };
            if check_category(stem).is_err() {
                continue;
            }
            if let Some(env) = read_envelope(&path)? {
                out.insert(stem.to_owned(), data_of(env)?);
            }
        }
        Ok(out)
    }

    pub fn set_pending(&self, category: &str, data: &Value) -> io::Result<()> {
        check_category(category)?;
        write_private(
            &self.pending_path(category),
            envelope_text(0, data)?.as_bytes(),
        )
    }

    pub fn clear_pending(&self, category: &str) -> io::Result<()> {
        check_category(category)?;
        match std::fs::remove_file(self.pending_path(category)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    /// Makes `data` the applied state: the old one moves to `history/`.
    /// Returns the new version number.
    pub fn commit(&self, category: &str, data: &Value) -> io::Result<u32> {
        check_category(category)?;
        let current = self.current_path(category);
        let version = read_envelope(&current)?.map_or(0, |e| e.version);
        if current.exists() {
            let hist = self.dir.join("history");
            std::fs::create_dir_all(&hist)?;
            std::fs::copy(&current, hist.join(format!("{category}.{version}.toml")))?;
            if let Some(old) = version.checked_sub(KEEP_HISTORY) {
                let _ = std::fs::remove_file(hist.join(format!("{category}.{old}.toml")));
            }
        }
        let next = version + 1;
        write_private(&current, envelope_text(next, data)?.as_bytes())?;
        Ok(next)
    }

    // ───────────── in-flight apply ─────────────

    pub fn write_inflight(
        &self,
        meta: &InflightMeta,
        snapshots: &BTreeMap<String, String>,
    ) -> io::Result<()> {
        let dir = self.inflight_dir();
        for (cat, snap) in snapshots {
            check_category(cat)?;
            write_private(&dir.join(format!("{cat}.snap")), snap.as_bytes())?;
        }
        // The meta file is written last: its presence means the snapshots are complete.
        write_private(
            &dir.join("meta.json"),
            &serde_json::to_vec(meta).map_err(io::Error::other)?,
        )
    }

    pub fn read_inflight(&self) -> io::Result<Option<(InflightMeta, BTreeMap<String, String>)>> {
        let dir = self.inflight_dir();
        let meta: InflightMeta = match std::fs::read(dir.join("meta.json")) {
            Ok(b) => serde_json::from_slice(&b)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        let mut snaps = BTreeMap::new();
        for cat in &meta.categories {
            check_category(cat)?;
            snaps.insert(
                cat.clone(),
                std::fs::read_to_string(dir.join(format!("{cat}.snap")))?,
            );
        }
        Ok(Some((meta, snaps)))
    }

    pub fn clear_inflight(&self) -> io::Result<()> {
        match std::fs::remove_dir_all(self.inflight_dir()) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lanfold-store-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn commit_versions_and_keeps_history() {
        let dir = tmp("commit");
        let s = StateStore::new(&dir);
        assert_eq!(s.current("firewall").expect("ok"), None);
        assert_eq!(s.version("firewall").expect("ok"), 0);
        assert_eq!(s.commit("firewall", &json!({"a": 1})).expect("commit"), 1);
        assert_eq!(
            s.commit("firewall", &json!({"a": 2, "list": [1, 2], "on": true}))
                .expect("commit"),
            2
        );
        assert_eq!(
            s.current("firewall").expect("ok"),
            Some(json!({"a": 2, "list": [1, 2], "on": true}))
        );
        let first = std::fs::read_to_string(dir.join("history/firewall.1.toml")).expect("history");
        assert!(first.contains("version = 1"), "{first}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn history_is_trimmed() {
        let dir = tmp("trim");
        let s = StateStore::new(&dir);
        for n in 0..15 {
            s.commit("x", &json!({ "n": n })).expect("commit");
        }
        let kept = std::fs::read_dir(dir.join("history")).expect("dir").count();
        assert!(kept <= 11, "{kept} history files");
        assert!(!dir.join("history/x.1.toml").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pending_round_trip_and_clear() {
        let dir = tmp("pending");
        let s = StateStore::new(&dir);
        assert!(s.pending().expect("ok").is_empty());
        s.set_pending("firewall", &json!({"rules": [{"id": "a"}]}))
            .expect("set");
        s.set_pending("lan", &json!({"x": "y"})).expect("set");
        let p = s.pending().expect("ok");
        assert_eq!(p.len(), 2);
        assert_eq!(p["firewall"], json!({"rules": [{"id": "a"}]}));
        s.clear_pending("firewall").expect("clear");
        s.clear_pending("firewall").expect("clearing twice is fine");
        assert_eq!(s.pending().expect("ok").len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_paths_and_nulls() {
        let dir = tmp("bad");
        let s = StateStore::new(&dir);
        for bad in ["../x", "a/b", "", "A", "x.toml", "a b"] {
            assert!(s.commit(bad, &json!({})).is_err(), "{bad}");
            assert!(s.current(bad).is_err(), "{bad}");
        }
        // TOML has no null: object members that are null are dropped, a null in an array is an error.
        s.commit(
            "x",
            &json!({"keep": 1, "gone": null, "nested": {"also": null}}),
        )
        .expect("nulls in objects are dropped");
        assert_eq!(
            s.current("x").expect("ok"),
            Some(json!({"keep": 1, "nested": {}}))
        );
        let err = s
            .commit("y", &json!({"list": [1, null]}))
            .expect_err("null in an array has no TOML form");
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn inflight_round_trip() {
        let dir = tmp("inflight");
        let s = StateStore::new(&dir);
        assert!(s.read_inflight().expect("ok").is_none());
        let meta = InflightMeta {
            id: "abc".into(),
            categories: vec!["network".into(), "firewall".into()],
            started_ms: 5,
        };
        let snaps: BTreeMap<String, String> = [
            ("network".to_owned(), "N".to_owned()),
            ("firewall".to_owned(), "table inet lanfold {}\n".to_owned()),
        ]
        .into();
        s.write_inflight(&meta, &snaps).expect("write");
        assert_eq!(s.read_inflight().expect("ok"), Some((meta, snaps)));
        s.clear_inflight().expect("clear");
        assert!(s.read_inflight().expect("ok").is_none());
        s.clear_inflight().expect("clearing twice is fine");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_newer_schema_is_refused() {
        let dir = tmp("newer");
        std::fs::create_dir_all(&dir).expect("mkdir");
        std::fs::write(
            dir.join("x.toml"),
            "schema_version = 99\nversion = 1\nsaved_at_ms = 0\n[data]\n",
        )
        .expect("write");
        assert!(StateStore::new(&dir).current("x").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
