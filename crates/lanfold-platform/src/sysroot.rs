//! Read-only access to a Linux filesystem tree, rooted either at `/` (live)
//! or at a fixture directory (fake mode), so every probe is testable on any OS.

use std::fs;
use std::path::{Path, PathBuf};

/// Upper bound for any single probe file; `/proc` and `/sys` entries are tiny,
/// so anything larger is not what we expect and is ignored.
const MAX_FILE_BYTES: u64 = 1 << 20;

#[derive(Debug, Clone)]
pub(crate) struct SysRoot {
    root: PathBuf,
}

impl SysRoot {
    pub(crate) fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Maps an absolute Linux path (`/etc/os-release`) into this root,
    /// component by component so it works with any host path separator.
    pub(crate) fn path(&self, abs: &str) -> PathBuf {
        let mut p = self.root.clone();
        for c in abs
            .split('/')
            .filter(|c| !c.is_empty() && *c != "." && *c != "..")
        {
            p.push(c);
        }
        p
    }

    pub(crate) fn read(&self, abs: &str) -> Option<String> {
        read_limited(&self.path(abs))
    }

    /// Reads a file and trims whitespace and the NUL terminator device-tree strings carry.
    pub(crate) fn read_trimmed(&self, abs: &str) -> Option<String> {
        let s = self.read(abs)?;
        let t = s.trim_matches(|c: char| c.is_whitespace() || c == '\0');
        (!t.is_empty()).then(|| t.to_owned())
    }

    pub(crate) fn exists(&self, abs: &str) -> bool {
        self.path(abs).exists()
    }

    pub(crate) fn is_dir(&self, abs: &str) -> bool {
        self.path(abs).is_dir()
    }

    /// Sorted entry names of a directory; empty if it cannot be read.
    pub(crate) fn dir_names(&self, abs: &str) -> Vec<String> {
        let Ok(rd) = fs::read_dir(self.path(abs)) else {
            return Vec::new();
        };
        let mut names: Vec<String> = rd
            .filter_map(Result::ok)
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        names.sort();
        names
    }
}

fn read_limited(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    // Files in /proc and /sys report a size of 0 (or 4096); only reject
    // regular files that are clearly too big.
    if meta.len() > MAX_FILE_BYTES {
        return None;
    }
    fs::read_to_string(path).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_ignores_traversal_components() {
        let r = SysRoot::new("base");
        assert_eq!(
            r.path("/etc/../os-release"),
            Path::new("base").join("etc").join("os-release")
        );
    }
}
