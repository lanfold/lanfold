//! The agent's firewall methods: thin glue over the apply engine. Nothing here
//! touches the system itself; changes go through `Engine`, which snapshots,
//! applies, health-checks and rolls back.

use std::time::Instant;

use lanfold_core::apply::ApplyError;
use lanfold_proto::api::{ApiError, ApplyHandle, ApplyStatus, FirewallView, PlanEntry};
use lanfold_proto::rpc::FirewallOp;
use serde::Serialize;
use serde_json::Value;

use crate::agent::Agent;

/// How an engine error reaches the API: a stable code, a key the frontend
/// translates, and the engine's own wording as detail.
pub fn api_error(e: &ApplyError) -> ApiError {
    let (code, key) = match e {
        ApplyError::Busy => ("busy", "error.apply_busy"),
        ApplyError::NothingPending => ("nothing_pending", "error.nothing_pending"),
        ApplyError::NotPending => ("not_pending", "error.apply_not_pending"),
        ApplyError::UnknownCategory(_) => ("bad_params", "error.not_found"),
        ApplyError::Invalid { .. } => ("invalid", "error.invalid_config"),
        ApplyError::Backend { .. } => ("backend_failed", "error.backend_failed"),
        ApplyError::RolledBack(_) => ("rolled_back", "error.rolled_back"),
        ApplyError::RollbackFailed(_) => ("rollback_failed", "error.rollback_failed"),
        ApplyError::Store(_) => ("store", "error.agent_unavailable"),
    };
    ApiError::new(code, key).with_detail(e.to_string())
}

fn json<T: Serialize>(v: &T) -> Result<Value, ApiError> {
    serde_json::to_value(v).map_err(|e| {
        ApiError::new("internal", "error.agent_unavailable").with_detail(e.to_string())
    })
}

impl Agent {
    /// The methods of one category of desired state (`firewall`, `network`). Plan, apply,
    /// confirm and rollback act on every pending category at once.
    pub(crate) async fn changes(
        &self,
        category: &'static str,
        op: FirewallOp,
    ) -> Result<Value, ApiError> {
        let engine = self
            .engine
            .as_ref()
            .filter(|e| e.has(category))
            .ok_or_else(|| {
                ApiError::new("firewall_unavailable", "error.agent_unavailable")
                    .with_detail(format!("this agent runs without a {category} backend"))
            })?;
        let fail = |e: ApplyError| api_error(&e);
        match op {
            FirewallOp::Get => {
                let mut current = engine.current(category).map_err(fail)?;
                let mut pending = engine.pending().map_err(fail)?.remove(category);
                for v in current.iter_mut().chain(pending.iter_mut()) {
                    engine.redact(category, v);
                }
                let waiting = engine.status(Instant::now()).map(|s| ApplyStatus {
                    id: s.id,
                    remaining_s: s.remaining_s,
                    categories: s.categories,
                });
                let (backend, features) = engine.backend_of(category).unwrap_or_default();
                json(&FirewallView {
                    current,
                    pending,
                    waiting,
                    backend: Some(backend).filter(|b| !b.is_empty()).map(str::to_owned),
                    features: features.iter().map(|f| (*f).to_owned()).collect(),
                })
            }
            FirewallOp::Save { actor, config } => {
                engine
                    .save_pending(&actor, category, &config)
                    .map_err(fail)?;
                json(&serde_json::json!({ "ok": true }))
            }
            FirewallOp::Plan => {
                let plan: Vec<PlanEntry> = engine
                    .plan()
                    .await
                    .map_err(fail)?
                    .into_iter()
                    .map(|p| PlanEntry {
                        category: p.category,
                        lines: p.lines,
                    })
                    .collect();
                json(&plan)
            }
            FirewallOp::Apply { actor } => {
                let h = engine.apply(&actor, Instant::now()).await.map_err(fail)?;
                json(&ApplyHandle {
                    id: h.id,
                    confirm_within_s: h.confirm_within_s,
                    categories: h.categories,
                })
            }
            FirewallOp::Confirm { actor, id } => {
                engine.confirm(&actor, &id).await.map_err(fail)?;
                json(&serde_json::json!({ "ok": true }))
            }
            FirewallOp::Rollback { actor, id } => {
                engine.rollback(&actor, &id).await.map_err(fail)?;
                json(&serde_json::json!({ "ok": true }))
            }
            FirewallOp::Discard { actor } => {
                engine.discard_pending(&actor, category).map_err(fail)?;
                json(&serde_json::json!({ "ok": true }))
            }
        }
    }
}

/// Text from the web server goes into a log file: bound it and keep control
/// characters (newlines above all) out, so one note is always one log line.
fn tidy(text: &str, max: usize) -> String {
    text.chars()
        .take(max)
        .map(|c| if c.is_control() { '?' } else { c })
        .collect()
}

impl Agent {
    /// Appends a note from the web server to the audit log (if there is one).
    pub(crate) fn audit_note(&self, note: lanfold_proto::api::AuditNote) {
        let Some(audit) = &self.audit else { return };
        audit.record(lanfold_core::audit::AuditEvent {
            ts_ms: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0)),
            actor: tidy(&note.actor, 64),
            action: tidy(&note.action, 64),
            ok: note.ok,
            detail: tidy(&note.detail, 512),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::tidy;

    #[test]
    fn notes_cannot_break_the_log_format() {
        assert_eq!(tidy("a\nb\r\tc\0d", 64), "a?b??c?d");
        assert_eq!(tidy(&"x".repeat(1000), 10).len(), 10);
        assert_eq!(tidy("ผู้ใช้", 64), "ผู้ใช้", "other scripts pass through");
    }
}
