//! Apply-with-rollback (brief §7).
//!
//! 1. changes are saved as *pending* (the system is not touched);
//! 2. [`Engine::plan`] says what would change;
//! 3. [`Engine::apply`] snapshots every affected category, applies them in
//!    dependency order, health-checks, and opens a confirmation window;
//! 4. [`Engine::confirm`] commits; if nobody confirms in time, or a health check
//!    fails, [`Engine::tick`] rolls everything back;
//! 5. the snapshots are on disk while the window is open, so
//!    [`Engine::recover`] can roll back after a crash or a reboot.
//!
//! The timer lives here (in the agent), never in the browser: a browser that
//! lost its connection because of the change still gets rolled back.

use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::audit::{Audit, AuditEvent};
use crate::store::{InflightMeta, StateStore};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// One category of desired state (firewall, network, ...) and how to put it on
/// the system. Backends implement this; the engine does the rest.
pub trait Applier: Send + Sync {
    /// Stable name used for files and the API: lowercase, digits, `_`, `-`.
    fn category(&self) -> &'static str;

    /// Rejects a desired state that must never reach the system.
    fn validate(&self, desired: &Value) -> Result<(), String>;

    /// Human-readable list of what applying `desired` would change.
    fn describe<'a>(
        &'a self,
        current: Option<&'a Value>,
        desired: &'a Value,
    ) -> BoxFuture<'a, Result<Vec<String>, String>>;

    /// The system's present state, in whatever form `restore` needs. Only the
    /// part this category owns (for the firewall: Lanfold's own table).
    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>>;

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>>;

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>>;

    /// Whether the system still works after the change (gateway reachable, DNS
    /// answering, the panel itself reachable...).
    fn health(&self) -> BoxFuture<'_, Result<(), String>>;

    /// The system component behind this category (`systemd-networkd`, `NetworkManager`),
    /// shown to the user. Empty when there is nothing worth naming.
    fn backend(&self) -> &'static str {
        ""
    }

    /// Takes the secrets (passphrases, keys) out of a desired state before it is shown to anyone.
    fn redact(&self, _desired: &mut Value) {}

    /// A saved state that leaves a secret out keeps the one in `previous`, so the user can
    /// edit everything else without being shown, or re-entering, the secret.
    fn keep_secrets(&self, _desired: &mut Value, _previous: &Value) {}

    /// Optional parts of the category's desired state this backend can apply
    /// (`dhcp_server`...). The UI offers only these; `validate` refuses the others.
    fn features(&self) -> &'static [&'static str] {
        &[]
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ApplyError {
    #[error("another apply is running or waiting for confirmation")]
    Busy,
    #[error("there is nothing to apply")]
    NothingPending,
    #[error("no apply with that id is waiting for confirmation")]
    NotPending,
    #[error("unknown category {0:?}")]
    UnknownCategory(String),
    #[error("invalid {category}: {message}")]
    Invalid { category: String, message: String },
    #[error("{category}: {message}")]
    Backend { category: String, message: String },
    #[error("the change was rolled back: {0}")]
    RolledBack(String),
    #[error("the change failed and rolling back failed too, check the system by hand: {0}")]
    RollbackFailed(String),
    #[error("state store: {0}")]
    Store(String),
}

impl ApplyError {
    fn store(e: &std::io::Error) -> Self {
        Self::Store(e.to_string())
    }
}

/// What [`Engine::apply`] returns: confirm this id within the window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApplyHandle {
    pub id: String,
    pub confirm_within_s: u64,
    pub categories: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanEntry {
    pub category: String,
    pub lines: Vec<String>,
}

/// An apply waiting for confirmation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Status {
    pub id: String,
    pub remaining_s: u64,
    pub categories: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Tick {
    /// Nothing is waiting for confirmation.
    Idle,
    /// An apply is waiting and healthy.
    Waiting,
    /// The engine rolled back on its own; the reason is in the audit log too.
    RolledBack(String),
}

/// How putting one category's confirmed configuration back at start-up went.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestoreReport {
    pub category: String,
    pub result: Result<(), String>,
}

struct InFlight {
    id: String,
    deadline: Instant,
    categories: Vec<String>,
    snapshots: BTreeMap<String, String>,
    applied: BTreeMap<String, Value>,
}

pub struct Engine {
    appliers: Vec<Arc<dyn Applier>>,
    store: StateStore,
    audit: Arc<dyn Audit>,
    window: Duration,
    inflight: Mutex<Option<InFlight>>,
    busy: AtomicBool,
    counter: AtomicU64,
}

impl std::fmt::Debug for Engine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Engine")
            .field(
                "categories",
                &self
                    .appliers
                    .iter()
                    .map(|a| a.category())
                    .collect::<Vec<_>>(),
            )
            .field("window", &self.window)
            .finish_non_exhaustive()
    }
}

/// Only one of apply / confirm / rollback / tick runs at a time.
struct BusyGuard<'a>(&'a AtomicBool);

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0))
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Engine {
    /// `appliers` are in dependency order: network first, then DHCP/DNS,
    /// firewall, Wi-Fi, services. They are applied in this order and restored in
    /// the reverse one. `window` is how long the user has to confirm.
    pub fn new(
        appliers: Vec<Arc<dyn Applier>>,
        store: StateStore,
        audit: Arc<dyn Audit>,
        window: Duration,
    ) -> Self {
        Self {
            appliers,
            store,
            audit,
            window,
            inflight: Mutex::new(None),
            busy: AtomicBool::new(false),
            counter: AtomicU64::new(0),
        }
    }

    fn record(&self, actor: &str, action: &str, ok: bool, detail: impl Into<String>) {
        self.audit.record(AuditEvent {
            ts_ms: now_ms(),
            actor: actor.to_owned(),
            action: action.to_owned(),
            ok,
            detail: detail.into(),
        });
    }

    fn try_busy(&self) -> Option<BusyGuard<'_>> {
        self.busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| BusyGuard(&self.busy))
    }

    /// Whether a backend for `category` is installed in this engine.
    pub fn has(&self, category: &str) -> bool {
        self.appliers.iter().any(|a| a.category() == category)
    }

    /// The backend's name and optional features for a category, if it has an applier.
    pub fn backend_of(&self, category: &str) -> Option<(&'static str, &'static [&'static str])> {
        self.applier(category)
            .ok()
            .map(|a| (a.backend(), a.features()))
    }

    fn applier(&self, category: &str) -> Result<&Arc<dyn Applier>, ApplyError> {
        self.appliers
            .iter()
            .find(|a| a.category() == category)
            .ok_or_else(|| ApplyError::UnknownCategory(category.to_owned()))
    }

    // ───────────── pending changes ─────────────

    /// Saves a change without touching the system.
    pub fn save_pending(
        &self,
        actor: &str,
        category: &str,
        desired: &Value,
    ) -> Result<(), ApplyError> {
        let a = self.applier(category)?;
        let mut desired = desired.clone();
        let previous = match self
            .store
            .pending()
            .map_err(|e| ApplyError::store(&e))?
            .remove(category)
        {
            Some(p) => Some(p),
            None => self
                .store
                .current(category)
                .map_err(|e| ApplyError::store(&e))?,
        };
        a.keep_secrets(&mut desired, &previous.unwrap_or(Value::Null));
        a.validate(&desired)
            .map_err(|message| ApplyError::Invalid {
                category: category.to_owned(),
                message,
            })?;
        self.store
            .set_pending(category, &desired)
            .map_err(|e| ApplyError::store(&e))?;
        self.record(actor, &format!("save {category}"), true, "");
        Ok(())
    }

    pub fn discard_pending(&self, actor: &str, category: &str) -> Result<(), ApplyError> {
        self.applier(category)?;
        self.store
            .clear_pending(category)
            .map_err(|e| ApplyError::store(&e))?;
        self.record(actor, &format!("discard {category}"), true, "");
        Ok(())
    }

    /// `desired` of `category` without its secrets, for showing.
    pub fn redact(&self, category: &str, desired: &mut Value) {
        if let Ok(a) = self.applier(category) {
            a.redact(desired);
        }
    }

    pub fn pending(&self) -> Result<BTreeMap<String, Value>, ApplyError> {
        self.store.pending().map_err(|e| ApplyError::store(&e))
    }

    pub fn current(&self, category: &str) -> Result<Option<Value>, ApplyError> {
        self.applier(category)?;
        self.store
            .current(category)
            .map_err(|e| ApplyError::store(&e))
    }

    /// What applying the pending changes would do.
    pub async fn plan(&self) -> Result<Vec<PlanEntry>, ApplyError> {
        let pending = self.pending()?;
        let mut out = Vec::new();
        for a in &self.appliers {
            let Some(desired) = pending.get(a.category()) else {
                continue;
            };
            let current = self
                .store
                .current(a.category())
                .map_err(|e| ApplyError::store(&e))?;
            let lines = a
                .describe(current.as_ref(), desired)
                .await
                .map_err(|message| ApplyError::Backend {
                    category: a.category().to_owned(),
                    message,
                })?;
            out.push(PlanEntry {
                category: a.category().to_owned(),
                lines,
            });
        }
        Ok(out)
    }

    // ───────────── apply / confirm / rollback ─────────────

    /// Puts every pending change on the system and opens the confirmation window.
    pub async fn apply(&self, actor: &str, now: Instant) -> Result<ApplyHandle, ApplyError> {
        let _busy = self.try_busy().ok_or(ApplyError::Busy)?;
        if lock(&self.inflight).is_some() {
            return Err(ApplyError::Busy);
        }
        let pending = self.pending()?;
        let work: Vec<(&Arc<dyn Applier>, &Value)> = self
            .appliers
            .iter()
            .filter_map(|a| pending.get(a.category()).map(|v| (a, v)))
            .collect();
        if work.is_empty() {
            return Err(ApplyError::NothingPending);
        }
        for (a, desired) in &work {
            a.validate(desired).map_err(|message| ApplyError::Invalid {
                category: a.category().to_owned(),
                message,
            })?;
        }

        // Snapshot everything first: if one snapshot fails, nothing was changed yet.
        let mut snapshots = BTreeMap::new();
        for (a, _) in &work {
            let snap = a.snapshot().await.map_err(|message| ApplyError::Backend {
                category: a.category().to_owned(),
                message: format!("cannot snapshot: {message}"),
            })?;
            snapshots.insert(a.category().to_owned(), snap);
        }
        let categories: Vec<String> = work.iter().map(|(a, _)| a.category().to_owned()).collect();
        let id = format!(
            "{:x}-{}",
            now_ms(),
            self.counter.fetch_add(1, Ordering::Relaxed)
        );
        self.store
            .write_inflight(
                &InflightMeta {
                    id: id.clone(),
                    categories: categories.clone(),
                    started_ms: now_ms(),
                },
                &snapshots,
            )
            .map_err(|e| ApplyError::store(&e))?;

        for (i, (a, desired)) in work.iter().enumerate() {
            if let Err(message) = a.apply(desired).await {
                // The failing category may be half-applied: restore it as well.
                let touched = &categories[..=i];
                let detail = format!("{}: {message}", a.category());
                self.record(actor, "apply", false, &detail);
                return Err(self.fail_and_restore(touched, &snapshots, &detail).await);
            }
        }
        if let Err(detail) = self.check_health(&categories).await {
            self.record(
                actor,
                "apply",
                false,
                format!("health check failed: {detail}"),
            );
            return Err(self
                .fail_and_restore(
                    &categories,
                    &snapshots,
                    &format!("health check failed: {detail}"),
                )
                .await);
        }

        let applied = work
            .iter()
            .map(|(a, v)| (a.category().to_owned(), (*v).clone()))
            .collect();
        *lock(&self.inflight) = Some(InFlight {
            id: id.clone(),
            deadline: now + self.window,
            categories: categories.clone(),
            snapshots,
            applied,
        });
        self.record(actor, "apply", true, categories.join(", "));
        Ok(ApplyHandle {
            id,
            confirm_within_s: self.window.as_secs(),
            categories,
        })
    }

    /// Keeps the applied change. Fails (and rolls back) if the system is unhealthy.
    pub async fn confirm(&self, actor: &str, id: &str) -> Result<(), ApplyError> {
        let _busy = self.try_busy().ok_or(ApplyError::Busy)?;
        let categories = match &*lock(&self.inflight) {
            Some(f) if f.id == id => f.categories.clone(),
            _ => return Err(ApplyError::NotPending),
        };
        if let Err(detail) = self.check_health(&categories).await {
            self.record(
                actor,
                "confirm",
                false,
                format!("health check failed: {detail}"),
            );
            let reason = format!("health check failed at confirmation: {detail}");
            return Err(self
                .rollback_inflight("system", &reason)
                .await
                .err()
                .unwrap_or(ApplyError::RolledBack(reason)));
        }
        let Some(f) = lock(&self.inflight).take() else {
            return Err(ApplyError::NotPending);
        };
        for cat in &f.categories {
            let Some(desired) = f.applied.get(cat) else {
                continue;
            };
            self.store
                .commit(cat, desired)
                .map_err(|e| ApplyError::store(&e))?;
            self.store
                .clear_pending(cat)
                .map_err(|e| ApplyError::store(&e))?;
        }
        self.store
            .clear_inflight()
            .map_err(|e| ApplyError::store(&e))?;
        self.record(actor, "confirm", true, f.categories.join(", "));
        Ok(())
    }

    /// Undoes the apply that is waiting for confirmation (the user pressed "roll back").
    pub async fn rollback(&self, actor: &str, id: &str) -> Result<(), ApplyError> {
        let _busy = self.try_busy().ok_or(ApplyError::Busy)?;
        match &*lock(&self.inflight) {
            Some(f) if f.id == id => {}
            _ => return Err(ApplyError::NotPending),
        }
        self.rollback_inflight(actor, "rolled back by the user")
            .await
    }

    /// Call every second or two: rolls back when the window ran out or the
    /// system stopped being healthy.
    pub async fn tick(&self, now: Instant) -> Tick {
        let Some(_busy) = self.try_busy() else {
            return Tick::Waiting;
        };
        let (deadline, categories) = match &*lock(&self.inflight) {
            Some(f) => (f.deadline, f.categories.clone()),
            None => return Tick::Idle,
        };
        let reason = if now >= deadline {
            "not confirmed in time".to_owned()
        } else if let Err(detail) = self.check_health(&categories).await {
            format!("health check failed: {detail}")
        } else {
            return Tick::Waiting;
        };
        match self.rollback_inflight("system", &reason).await {
            Ok(()) => Tick::RolledBack(reason),
            Err(e) => Tick::RolledBack(format!("{reason}; {e}")),
        }
    }

    pub fn status(&self, now: Instant) -> Option<Status> {
        lock(&self.inflight).as_ref().map(|f| Status {
            id: f.id.clone(),
            remaining_s: f.deadline.saturating_duration_since(now).as_secs(),
            categories: f.categories.clone(),
        })
    }

    /// Run once at start-up: an unconfirmed apply that survived a crash or a
    /// reboot is rolled back. Returns whether there was one.
    pub async fn recover(&self) -> Result<bool, ApplyError> {
        let _busy = self.try_busy().ok_or(ApplyError::Busy)?;
        let Some((meta, snapshots)) = self
            .store
            .read_inflight()
            .map_err(|e| ApplyError::store(&e))?
        else {
            return Ok(false);
        };
        let result = self.restore_all(&meta.categories, &snapshots).await;
        self.store
            .clear_inflight()
            .map_err(|e| ApplyError::store(&e))?;
        match result {
            Ok(()) => {
                self.record(
                    "system",
                    "recover",
                    true,
                    format!("rolled back {}", meta.categories.join(", ")),
                );
                Ok(true)
            }
            Err(e) => {
                self.record("system", "recover", false, &e);
                Err(ApplyError::RollbackFailed(e))
            }
        }
    }

    /// Run at start-up, after [`Engine::recover`]: puts the configurations the
    /// user already confirmed back on the system, because most of what Lanfold
    /// controls (the kernel's firewall, for one) does not survive a reboot.
    ///
    /// Only confirmed state is restored, never a pending edit, and no
    /// confirmation window opens: nobody is there to press the button, and a
    /// timer would remove the firewall a minute and a half after every boot. It is
    /// the same safe sequence as an apply otherwise: validate, snapshot, apply,
    /// health-check, and undo on failure. A category that cannot be restored is
    /// reported and left as it was (for the firewall that means no table), which
    /// never locks anybody out; the report is for the agent to shout about.
    pub async fn restore_confirmed(&self) -> Result<Vec<RestoreReport>, ApplyError> {
        let _busy = self.try_busy().ok_or(ApplyError::Busy)?;
        if lock(&self.inflight).is_some() {
            return Err(ApplyError::Busy);
        }
        let mut reports = Vec::new();
        for a in &self.appliers {
            let category = a.category().to_owned();
            let result = match self.store.current(a.category()) {
                Ok(None) => continue,
                Ok(Some(desired)) => self.restore_one(a.as_ref(), &desired).await,
                Err(e) => Err(format!("cannot read the confirmed state: {e}")),
            };
            self.record(
                "system",
                "boot restore",
                result.is_ok(),
                match &result {
                    Ok(()) => category.clone(),
                    Err(e) => format!("{category}: {e}"),
                },
            );
            reports.push(RestoreReport { category, result });
        }
        Ok(reports)
    }

    async fn restore_one(&self, a: &dyn Applier, desired: &Value) -> Result<(), String> {
        a.validate(desired)?;
        let snapshot = a
            .snapshot()
            .await
            .map_err(|m| format!("cannot snapshot: {m}"))?;
        let failure = match a.apply(desired).await {
            Err(m) => Some(m),
            Ok(()) => a
                .health()
                .await
                .err()
                .map(|m| format!("health check failed: {m}")),
        };
        let Some(why) = failure else {
            return Ok(());
        };
        Err(match a.restore(&snapshot).await {
            Ok(()) => format!("{why} (rolled back)"),
            Err(e) => format!("{why}; rolling back failed too: {e}"),
        })
    }

    // ───────────── internals ─────────────

    async fn check_health(&self, categories: &[String]) -> Result<(), String> {
        for cat in categories {
            if let Ok(a) = self.applier(cat) {
                a.health().await.map_err(|m| format!("{cat}: {m}"))?;
            }
        }
        Ok(())
    }

    /// Restores the categories in reverse apply order. Keeps going after a
    /// failure so as much as possible is undone, and reports every failure.
    async fn restore_all(
        &self,
        categories: &[String],
        snapshots: &BTreeMap<String, String>,
    ) -> Result<(), String> {
        let mut failures = Vec::new();
        for cat in categories.iter().rev() {
            let Some(snap) = snapshots.get(cat) else {
                continue;
            };
            match self.applier(cat) {
                Ok(a) => {
                    if let Err(m) = a.restore(snap).await {
                        failures.push(format!("{cat}: {m}"));
                    }
                }
                Err(e) => failures.push(e.to_string()),
            }
        }
        if failures.is_empty() {
            Ok(())
        } else {
            Err(failures.join("; "))
        }
    }

    /// An apply that never got to the confirmation window: undo what was done.
    async fn fail_and_restore(
        &self,
        touched: &[String],
        snapshots: &BTreeMap<String, String>,
        detail: &str,
    ) -> ApplyError {
        let restored = self.restore_all(touched, snapshots).await;
        let _ = self.store.clear_inflight();
        match restored {
            Ok(()) => {
                self.record("system", "rollback", true, detail);
                ApplyError::RolledBack(detail.to_owned())
            }
            Err(e) => {
                self.record("system", "rollback", false, &e);
                ApplyError::RollbackFailed(format!("{detail}; {e}"))
            }
        }
    }

    /// Rolls back the apply waiting for confirmation. The caller holds the busy guard.
    async fn rollback_inflight(&self, actor: &str, reason: &str) -> Result<(), ApplyError> {
        let Some(f) = lock(&self.inflight).take() else {
            return Err(ApplyError::NotPending);
        };
        let restored = self.restore_all(&f.categories, &f.snapshots).await;
        let _ = self.store.clear_inflight();
        match restored {
            Ok(()) => {
                self.record(actor, "rollback", true, reason);
                Ok(())
            }
            Err(e) => {
                self.record(actor, "rollback", false, format!("{reason}; {e}"));
                Err(ApplyError::RollbackFailed(e))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::audit::MemAudit;
    use crate::fake::{FakeApplier, Log};

    struct Rig {
        engine: Engine,
        net: Arc<FakeApplier>,
        fw: Arc<FakeApplier>,
        log: Log,
        audit: Arc<MemAudit>,
        dir: std::path::PathBuf,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn engine_over(
        dir: &std::path::Path,
        net: &Arc<FakeApplier>,
        fw: &Arc<FakeApplier>,
        audit: &Arc<MemAudit>,
    ) -> Engine {
        Engine::new(
            vec![net.clone(), fw.clone()],
            StateStore::new(dir),
            audit.clone(),
            Duration::from_secs(90),
        )
    }

    fn rig(name: &str) -> Rig {
        let dir =
            std::env::temp_dir().join(format!("lanfold-engine-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let log = Log::default();
        let net = Arc::new(FakeApplier::new(
            "network",
            &log,
            json!({"lan": "10.0.0.1/24"}),
        ));
        let fw = Arc::new(FakeApplier::new(
            "firewall",
            &log,
            json!({"input": "reject"}),
        ));
        let audit = Arc::new(MemAudit::default());
        Rig {
            engine: engine_over(&dir, &net, &fw, &audit),
            net,
            fw,
            log,
            audit,
            dir,
        }
    }

    #[tokio::test]
    async fn apply_then_confirm_commits_in_dependency_order() {
        let r = rig("confirm");
        let t0 = Instant::now();
        // Saved in the "wrong" order on purpose.
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        r.engine
            .save_pending("a", "network", &json!({"lan": "10.9.0.1/24"}))
            .expect("save");
        assert_eq!(r.engine.pending().expect("p").len(), 2);

        let h = r.engine.apply("a", t0).await.expect("apply");
        assert_eq!(h.categories, ["network", "firewall"]);
        assert_eq!(h.confirm_within_s, 90);
        assert_eq!(r.net.actual(), json!({"lan": "10.9.0.1/24"}));
        assert_eq!(r.fw.actual(), json!({"input": "drop"}));
        assert_eq!(
            r.log.entries(),
            [
                "network:snapshot",
                "firewall:snapshot",
                "network:apply",
                "firewall:apply",
                "network:health",
                "firewall:health"
            ]
        );
        // Not committed yet: still pending, nothing current.
        assert_eq!(r.engine.current("firewall").expect("c"), None);
        assert_eq!(r.engine.status(t0).map(|s| s.remaining_s), Some(90));

        r.engine.confirm("a", &h.id).await.expect("confirm");
        assert_eq!(
            r.engine.current("firewall").expect("c"),
            Some(json!({"input": "drop"}))
        );
        assert_eq!(
            r.engine.current("network").expect("c"),
            Some(json!({"lan": "10.9.0.1/24"}))
        );
        assert!(r.engine.pending().expect("p").is_empty());
        assert!(r.engine.status(t0).is_none());
        assert_eq!(
            r.audit.actions(),
            ["save firewall", "save network", "apply", "confirm"]
        );
    }

    #[tokio::test]
    async fn an_unconfirmed_apply_is_rolled_back_when_the_window_ends() {
        let r = rig("timeout");
        let t0 = Instant::now();
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        let h = r.engine.apply("a", t0).await.expect("apply");
        assert_eq!(r.fw.actual(), json!({"input": "drop"}));

        assert_eq!(
            r.engine.tick(t0 + Duration::from_secs(89)).await,
            Tick::Waiting
        );
        assert_eq!(
            r.fw.actual(),
            json!({"input": "drop"}),
            "still inside the window"
        );
        match r.engine.tick(t0 + Duration::from_secs(90)).await {
            Tick::RolledBack(why) => assert!(why.contains("not confirmed"), "{why}"),
            other => panic!("expected a rollback, got {other:?}"),
        }
        assert_eq!(
            r.fw.actual(),
            json!({"input": "reject"}),
            "back to the snapshot"
        );
        assert_eq!(
            r.engine.current("firewall").expect("c"),
            None,
            "never committed"
        );
        assert_eq!(
            r.engine.pending().expect("p").len(),
            1,
            "the edit is kept so the user can adjust it"
        );
        assert_eq!(
            r.engine.tick(t0 + Duration::from_secs(200)).await,
            Tick::Idle
        );
        assert!(matches!(
            r.engine.confirm("a", &h.id).await,
            Err(ApplyError::NotPending)
        ));
        assert_eq!(
            r.audit
                .events()
                .last()
                .map(|e| (e.actor.as_str(), e.action.as_str())),
            Some(("system", "rollback"))
        );
    }

    #[tokio::test]
    async fn a_failing_backend_undoes_the_ones_already_applied() {
        let r = rig("fail");
        r.engine
            .save_pending("a", "network", &json!({"lan": "10.9.0.1/24"}))
            .expect("save");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        r.fw.fail_apply("nft rejected the ruleset");
        let err = r
            .engine
            .apply("a", Instant::now())
            .await
            .expect_err("fails");
        assert!(
            matches!(&err, ApplyError::RolledBack(m) if m.contains("nft rejected")),
            "{err:?}"
        );
        assert_eq!(
            r.net.actual(),
            json!({"lan": "10.0.0.1/24"}),
            "network restored"
        );
        assert_eq!(
            r.fw.actual(),
            json!({"input": "reject"}),
            "firewall restored too"
        );
        let log = r.log.entries();
        let restores: Vec<&String> = log.iter().filter(|e| e.ends_with(":restore")).collect();
        assert_eq!(
            restores,
            ["firewall:restore", "network:restore"],
            "reverse order"
        );
        assert!(r.engine.status(Instant::now()).is_none());
        assert_eq!(r.engine.pending().expect("p").len(), 2, "pending kept");
        // The engine is usable again.
        r.fw.clear_failures();
        r.engine
            .apply("a", Instant::now())
            .await
            .expect("second try works");
    }

    #[tokio::test]
    async fn an_unhealthy_system_right_after_apply_is_rolled_back() {
        let r = rig("health-now");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        r.fw.fail_health("gateway unreachable");
        let err = r
            .engine
            .apply("a", Instant::now())
            .await
            .expect_err("fails");
        assert!(
            matches!(&err, ApplyError::RolledBack(m) if m.contains("gateway unreachable")),
            "{err:?}"
        );
        assert_eq!(r.fw.actual(), json!({"input": "reject"}));
    }

    #[tokio::test]
    async fn health_failing_inside_the_window_rolls_back_before_the_deadline() {
        let r = rig("health-later");
        let t0 = Instant::now();
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        let _h = r.engine.apply("a", t0).await.expect("apply");
        assert_eq!(
            r.engine.tick(t0 + Duration::from_secs(5)).await,
            Tick::Waiting
        );
        r.fw.fail_health("DNS stopped answering");
        match r.engine.tick(t0 + Duration::from_secs(10)).await {
            Tick::RolledBack(why) => assert!(why.contains("DNS stopped answering"), "{why}"),
            other => panic!("{other:?}"),
        }
        assert_eq!(r.fw.actual(), json!({"input": "reject"}));
    }

    #[tokio::test]
    async fn confirming_an_unhealthy_system_rolls_back_instead() {
        let r = rig("confirm-unhealthy");
        let t0 = Instant::now();
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        let h = r.engine.apply("a", t0).await.expect("apply");
        r.fw.fail_health("panel unreachable");
        assert!(matches!(
            r.engine.confirm("a", &h.id).await,
            Err(ApplyError::RolledBack(_))
        ));
        assert_eq!(r.fw.actual(), json!({"input": "reject"}));
        assert_eq!(r.engine.current("firewall").expect("c"), None);
    }

    #[tokio::test]
    async fn manual_rollback_and_guards() {
        let r = rig("manual");
        let t0 = Instant::now();
        assert!(matches!(
            r.engine.apply("a", t0).await,
            Err(ApplyError::NothingPending)
        ));
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        let h = r.engine.apply("a", t0).await.expect("apply");
        // A second apply while one waits for confirmation is refused.
        assert!(matches!(
            r.engine.apply("a", t0).await,
            Err(ApplyError::Busy)
        ));
        // Wrong ids are refused.
        assert!(matches!(
            r.engine.confirm("a", "nope").await,
            Err(ApplyError::NotPending)
        ));
        assert!(matches!(
            r.engine.rollback("a", "nope").await,
            Err(ApplyError::NotPending)
        ));
        r.engine.rollback("armzi", &h.id).await.expect("rollback");
        assert_eq!(r.fw.actual(), json!({"input": "reject"}));
        assert_eq!(
            r.audit.events().last().map(|e| e.actor.clone()),
            Some("armzi".to_owned())
        );
    }

    #[tokio::test]
    async fn invalid_changes_never_reach_the_system() {
        let r = rig("invalid");
        r.fw.reject_validation("zone wan has no interfaces");
        let err = r
            .engine
            .save_pending("a", "firewall", &json!({"x": 1}))
            .expect_err("invalid");
        assert!(
            matches!(&err, ApplyError::Invalid { category, message } if category == "firewall" && message.contains("no interfaces"))
        );
        assert!(r.engine.pending().expect("p").is_empty());
        assert!(matches!(
            r.engine.save_pending("a", "wifi", &json!({})),
            Err(ApplyError::UnknownCategory(_))
        ));
        assert!(r.log.entries().iter().all(|e| !e.ends_with(":apply")));
    }

    #[tokio::test]
    async fn a_snapshot_failure_leaves_the_system_untouched() {
        let r = rig("snap-fail");
        r.engine
            .save_pending("a", "network", &json!({"lan": "10.9.0.1/24"}))
            .expect("save");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        r.fw.fail_snapshot("nft not found");
        let err = r
            .engine
            .apply("a", Instant::now())
            .await
            .expect_err("fails");
        assert!(
            matches!(&err, ApplyError::Backend { category, .. } if category == "firewall"),
            "{err:?}"
        );
        assert_eq!(
            r.net.actual(),
            json!({"lan": "10.0.0.1/24"}),
            "nothing was applied"
        );
        assert!(
            r.log
                .entries()
                .iter()
                .all(|e| !e.ends_with(":apply") && !e.ends_with(":restore"))
        );
    }

    #[tokio::test]
    async fn a_failing_rollback_is_reported_loudly() {
        let r = rig("rollback-fail");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        r.fw.fail_apply("boom");
        r.fw.fail_restore("cannot restore");
        let err = r
            .engine
            .apply("a", Instant::now())
            .await
            .expect_err("fails");
        assert!(
            matches!(&err, ApplyError::RollbackFailed(m) if m.contains("boom") && m.contains("cannot restore")),
            "{err:?}"
        );
        assert_eq!(r.audit.events().last().map(|e| e.ok), Some(false));
    }

    #[tokio::test]
    async fn plan_lists_what_would_change_in_order() {
        let r = rig("plan");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        r.engine
            .save_pending("a", "network", &json!({"lan": "10.9.0.1/24"}))
            .expect("save");
        let plan = r.engine.plan().await.expect("plan");
        assert_eq!(
            plan.iter().map(|p| p.category.as_str()).collect::<Vec<_>>(),
            ["network", "firewall"]
        );
        assert!(
            plan[0].lines[0].starts_with("network:"),
            "{:?}",
            plan[0].lines
        );
        assert!(
            r.log.entries().iter().all(|e| !e.ends_with(":apply")),
            "planning must not apply"
        );
    }

    #[tokio::test]
    async fn a_crash_while_waiting_is_rolled_back_at_start_up() {
        let r = rig("crash");
        r.engine
            .save_pending("a", "network", &json!({"lan": "10.9.0.1/24"}))
            .expect("save");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        r.engine.apply("a", Instant::now()).await.expect("apply");
        assert_eq!(r.fw.actual(), json!({"input": "drop"}));

        // The agent dies here; a new one starts over the same state directory.
        let audit2 = Arc::new(MemAudit::default());
        let engine2 = engine_over(&r.dir, &r.net, &r.fw, &audit2);
        assert!(engine2.status(Instant::now()).is_none(), "memory is gone");
        assert!(
            engine2.recover().await.expect("recover"),
            "found an unconfirmed apply"
        );
        assert_eq!(r.net.actual(), json!({"lan": "10.0.0.1/24"}));
        assert_eq!(r.fw.actual(), json!({"input": "reject"}));
        assert_eq!(engine2.current("firewall").expect("c"), None);
        assert_eq!(
            engine2.pending().expect("p").len(),
            2,
            "the user's edits survive"
        );
        assert!(
            !engine2.recover().await.expect("again"),
            "recovering twice does nothing"
        );
        assert_eq!(audit2.actions(), ["recover"]);
    }

    #[tokio::test]
    async fn pending_changes_survive_a_restart_and_can_be_discarded() {
        let r = rig("restart");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        let engine2 = engine_over(&r.dir, &r.net, &r.fw, &r.audit);
        assert_eq!(
            engine2.pending().expect("p")["firewall"],
            json!({"input": "drop"})
        );
        engine2.discard_pending("a", "firewall").expect("discard");
        assert!(engine2.pending().expect("p").is_empty());
        assert!(matches!(
            engine2.apply("a", Instant::now()).await,
            Err(ApplyError::NothingPending)
        ));
    }

    #[tokio::test]
    async fn concurrent_applies_do_not_interleave() {
        let r = rig("concurrent");
        r.engine
            .save_pending("a", "firewall", &json!({"input": "drop"}))
            .expect("save");
        let t0 = Instant::now();
        let (a, b) = tokio::join!(r.engine.apply("a", t0), r.engine.apply("b", t0));
        let ok = [&a, &b].iter().filter(|x| x.is_ok()).count();
        assert_eq!(ok, 1, "exactly one apply wins: {a:?} / {b:?}");
        assert!(
            r.log
                .entries()
                .iter()
                .filter(|e| e.as_str() == "firewall:apply")
                .count()
                == 1,
            "{:?}",
            r.log.entries()
        );
    }

    // ───────────── restoring the confirmed state at start-up ─────────────

    /// Confirms `config` through the engine, then "reboots": the system forgets it.
    async fn confirmed_then_rebooted(r: &Rig, config: serde_json::Value) {
        r.engine
            .save_pending("a", "firewall", &config)
            .expect("save");
        let h = r.engine.apply("a", Instant::now()).await.expect("apply");
        r.engine.confirm("a", &h.id).await.expect("confirm");
        r.fw.reset_to(json!({"policy": "old"}));
    }

    #[tokio::test]
    async fn confirmed_state_is_put_back_after_a_reboot() {
        let r = rig("boot-restore");
        confirmed_then_rebooted(&r, json!({"policy": "new"})).await;
        assert_eq!(
            r.fw.actual(),
            json!({"policy": "old"}),
            "the system forgot it"
        );
        r.log.clear();

        let reports = r.engine.restore_confirmed().await.expect("restore");
        assert_eq!(
            reports,
            [RestoreReport {
                category: "firewall".into(),
                result: Ok(())
            }]
        );
        assert_eq!(r.fw.actual(), json!({"policy": "new"}));
        assert_eq!(
            r.log.entries(),
            ["firewall:snapshot", "firewall:apply", "firewall:health"],
            "the same safe sequence as an apply; the network category was never confirmed, so it is not touched"
        );
        // No window, nothing pending, nothing for a timer to undo.
        assert!(r.engine.status(Instant::now()).is_none());
        assert_eq!(
            r.engine
                .tick(Instant::now() + Duration::from_secs(1000))
                .await,
            Tick::Idle
        );
        assert_eq!(
            r.fw.actual(),
            json!({"policy": "new"}),
            "no timer removes it again"
        );
        let last = r.audit.events().pop().expect("audit");
        assert_eq!(
            (last.actor.as_str(), last.action.as_str(), last.ok),
            ("system", "boot restore", true)
        );
    }

    #[tokio::test]
    async fn only_confirmed_state_comes_back_never_a_pending_edit() {
        let r = rig("boot-pending");
        confirmed_then_rebooted(&r, json!({"policy": "confirmed"})).await;
        r.engine
            .save_pending("a", "firewall", &json!({"policy": "draft"}))
            .expect("save");
        r.engine.restore_confirmed().await.expect("restore");
        assert_eq!(r.fw.actual(), json!({"policy": "confirmed"}));
        assert_eq!(
            r.engine.pending().expect("p")["firewall"],
            json!({"policy": "draft"}),
            "the draft stays a draft"
        );
    }

    #[tokio::test]
    async fn nothing_confirmed_means_nothing_to_do() {
        let r = rig("boot-empty");
        assert!(
            r.engine
                .restore_confirmed()
                .await
                .expect("restore")
                .is_empty()
        );
        assert!(r.log.entries().is_empty());
        assert_eq!(r.fw.actual(), json!({"input": "reject"}), "untouched");
        assert!(r.audit.events().is_empty());
    }

    #[tokio::test]
    async fn a_state_that_no_longer_loads_is_undone_and_reported() {
        let r = rig("boot-fail");
        confirmed_then_rebooted(&r, json!({"policy": "new"})).await;
        r.fw.fail_apply("interface eth9 does not exist");
        let reports = r.engine.restore_confirmed().await.expect("restore");
        let err = reports[0].result.clone().expect_err("failed");
        assert!(
            err.contains("interface eth9") && err.contains("rolled back"),
            "{err}"
        );
        assert_eq!(
            r.fw.actual(),
            json!({"policy": "old"}),
            "left as it was, not half applied"
        );
        assert_eq!(r.audit.events().last().map(|e| e.ok), Some(false));
        // The confirmed state is still on record for the next start.
        assert_eq!(
            r.engine.current("firewall").expect("c"),
            Some(json!({"policy": "new"}))
        );
    }

    #[tokio::test]
    async fn an_unhealthy_result_at_boot_is_rolled_back_too() {
        let r = rig("boot-health");
        confirmed_then_rebooted(&r, json!({"policy": "new"})).await;
        r.fw.fail_health("gateway unreachable");
        let reports = r.engine.restore_confirmed().await.expect("restore");
        let err = reports[0].result.clone().expect_err("failed");
        assert!(
            err.contains("health check failed") && err.contains("gateway unreachable"),
            "{err}"
        );
        assert_eq!(r.fw.actual(), json!({"policy": "old"}));
    }

    #[tokio::test]
    async fn a_failed_snapshot_or_a_failed_undo_is_reported_not_hidden() {
        let r = rig("boot-snap");
        confirmed_then_rebooted(&r, json!({"policy": "new"})).await;
        r.fw.fail_snapshot("nft not found");
        let e = r.engine.restore_confirmed().await.expect("restore")[0]
            .result
            .clone()
            .expect_err("failed");
        assert!(
            e.contains("cannot snapshot") && e.contains("nft not found"),
            "{e}"
        );
        assert_eq!(
            r.fw.actual(),
            json!({"policy": "old"}),
            "nothing was applied without a snapshot"
        );
        r.fw.clear_failures();
        r.fw.fail_apply("boom");
        r.fw.fail_restore("cannot undo");
        let e = r.engine.restore_confirmed().await.expect("restore")[0]
            .result
            .clone()
            .expect_err("failed");
        assert!(
            e.contains("boom")
                && e.contains("rolling back failed too")
                && e.contains("cannot undo"),
            "{e}"
        );
    }

    #[tokio::test]
    async fn it_refuses_to_run_while_an_apply_waits_for_confirmation() {
        let r = rig("boot-busy");
        confirmed_then_rebooted(&r, json!({"policy": "new"})).await;
        r.engine
            .save_pending("a", "firewall", &json!({"policy": "next"}))
            .expect("save");
        r.engine.apply("a", Instant::now()).await.expect("apply");
        assert!(matches!(
            r.engine.restore_confirmed().await,
            Err(ApplyError::Busy)
        ));
    }
}
