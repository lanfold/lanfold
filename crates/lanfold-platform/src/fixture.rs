//! Fixtures: recorded machine states for fake mode and tests.
//!
//! Layout of `fixtures/<name>/`:
//! - `fixture.toml`: what cannot live in a filesystem tree (arch, D-Bus names).
//! - `rootfs/`: files laid out like a Linux root (`etc/os-release`, `proc/...`, `sys/...`).

use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::detect::Detector;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FixtureManifest {
    pub description: String,
    pub arch: String,
    /// Owned names on the system bus; absent means the machine has no bus.
    #[serde(default)]
    pub dbus_names: Option<Vec<String>>,
}

#[derive(Debug, thiserror::Error)]
pub enum FixtureError {
    #[error("cannot read {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("invalid fixture manifest {path}: {source}")]
    Manifest {
        path: PathBuf,
        #[source]
        source: toml::de::Error,
    },
    #[error("fixture {0} has no rootfs/ directory")]
    MissingRootfs(PathBuf),
}

#[derive(Debug, Clone)]
pub struct Fixture {
    pub dir: PathBuf,
    pub manifest: FixtureManifest,
}

impl Fixture {
    pub fn load(dir: &Path) -> Result<Self, FixtureError> {
        let path = dir.join("fixture.toml");
        let text = std::fs::read_to_string(&path).map_err(|source| FixtureError::Io {
            path: path.clone(),
            source,
        })?;
        let manifest =
            toml::from_str(&text).map_err(|source| FixtureError::Manifest { path, source })?;
        let rootfs = dir.join("rootfs");
        if !rootfs.is_dir() {
            return Err(FixtureError::MissingRootfs(dir.to_owned()));
        }
        Ok(Self {
            dir: dir.to_owned(),
            manifest,
        })
    }

    pub fn detector(&self) -> Detector {
        Detector::with_root(
            self.dir.join("rootfs"),
            self.manifest.arch.clone(),
            self.manifest.dbus_names.clone(),
        )
    }
}
