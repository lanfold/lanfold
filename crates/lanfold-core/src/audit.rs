//! The audit trail: who did what, and whether it worked.

use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditEvent {
    /// Unix time in milliseconds.
    pub ts_ms: u64,
    /// The signed-in user, or `system` for the engine's own actions (timeouts, recovery).
    pub actor: String,
    pub action: String,
    pub ok: bool,
    pub detail: String,
}

pub trait Audit: Send + Sync + std::fmt::Debug {
    fn record(&self, event: AuditEvent);
}

/// Drops everything (tests, or a machine without a writable audit log).
#[derive(Debug, Default)]
pub struct NullAudit;

impl Audit for NullAudit {
    fn record(&self, _event: AuditEvent) {}
}

/// Appends one JSON object per line to a file (mode 0600). A failed write is
/// reported on stderr rather than blocking the change that caused it.
#[derive(Debug)]
pub struct FileAudit {
    path: PathBuf,
    lock: Mutex<()>,
}

impl FileAudit {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            lock: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    /// Opens the log for appending, creating it (mode 0600) and its directory.
    fn open(&self) -> std::io::Result<std::fs::File> {
        if let Some(dir) = self.path.parent().filter(|d| !d.as_os_str().is_empty()) {
            std::fs::create_dir_all(dir)?;
        }
        let mut opts = std::fs::OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(&self.path)
    }

    /// Whether the log can be written. Call it at start-up: finding out in the
    /// middle of a firewall change that nothing is recorded is too late.
    pub fn check(&self) -> std::io::Result<()> {
        self.open().map(drop)
    }
}

impl Audit for FileAudit {
    fn record(&self, event: AuditEvent) {
        let _guard = self
            .lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let result = (|| -> std::io::Result<()> {
            let mut line = serde_json::to_vec(&event).map_err(std::io::Error::other)?;
            line.push(b'\n');
            self.open()?.write_all(&line)
        })();
        if let Err(e) = result {
            eprintln!(
                "lanfold: cannot write the audit log {}: {e}",
                self.path.display()
            );
        }
    }
}

/// Keeps events in memory.
#[derive(Debug, Default)]
pub struct MemAudit {
    events: Mutex<Vec<AuditEvent>>,
}

impl MemAudit {
    pub fn events(&self) -> Vec<AuditEvent> {
        self.events
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub fn actions(&self) -> Vec<String> {
        self.events().into_iter().map(|e| e.action).collect()
    }
}

impl Audit for MemAudit {
    fn record(&self, event: AuditEvent) {
        self.events
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_tells_a_writable_log_from_one_that_is_not() {
        let dir = std::env::temp_dir().join(format!("lanfold-audit-check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let ok = FileAudit::new(dir.join("deep/audit.log"));
        ok.check().expect("creates the directory and the file");
        assert!(ok.path().exists());
        // A directory where the file should be: not writable, and check() says so.
        std::fs::create_dir_all(dir.join("taken")).expect("mkdir");
        let bad = FileAudit::new(dir.join("taken"));
        assert!(bad.check().is_err());
        // check() does not write anything.
        assert_eq!(std::fs::metadata(ok.path()).expect("meta").len(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn file_audit_appends_json_lines() {
        let dir = std::env::temp_dir().join(format!("lanfold-audit-{}", std::process::id()));
        let path = dir.join("sub/audit.log");
        let a = FileAudit::new(&path);
        for n in 0..2 {
            a.record(AuditEvent {
                ts_ms: n,
                actor: "armzi".into(),
                action: "apply".into(),
                ok: n == 0,
                detail: "x".into(),
            });
        }
        let text = std::fs::read_to_string(&path).expect("log");
        let events: Vec<AuditEvent> = text
            .lines()
            .map(|l| serde_json::from_str(l).expect("json line"))
            .collect();
        assert_eq!(events.len(), 2);
        assert!(events[0].ok && !events[1].ok);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).expect("meta").permissions().mode() & 0o777,
                0o600
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
