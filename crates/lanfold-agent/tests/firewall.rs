//! The firewall methods over the agent socket, with a fake backend.

#![cfg(unix)]

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use lanfold_agent::agent::Agent;
use lanfold_agent::server;
use lanfold_core::apply::Engine;
use lanfold_core::audit::MemAudit;
use lanfold_core::fake::{FakeApplier, Log};
use lanfold_core::store::StateStore;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;

struct Rig {
    path: PathBuf,
    fake: Arc<FakeApplier>,
    audit: Arc<MemAudit>,
    task: tokio::task::JoinHandle<()>,
    dir: PathBuf,
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.task.abort();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

async fn rig(name: &str, with_engine: bool) -> Rig {
    let dir = std::env::temp_dir().join(format!("lanfold-agent-fw-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let fake = Arc::new(FakeApplier::new(
        "firewall",
        &Log::default(),
        json!({"policy": "old"}),
    ));
    let audit = Arc::new(MemAudit::default());
    let mut agent = Agent::new();
    if with_engine {
        agent = agent.with_audit(audit.clone());
        agent = agent.with_engine(Arc::new(Engine::new(
            vec![fake.clone()],
            StateStore::new(dir.join("state")),
            audit.clone(),
            Duration::from_secs(90),
        )));
    }
    let path = dir.join("agent.sock");
    let listener = server::bind(&path).await.expect("bind");
    let task = tokio::spawn(server::serve(listener, agent));
    Rig {
        path,
        fake,
        audit,
        task,
        dir,
    }
}

async fn call(r: &Rig, op: Value) -> Value {
    let stream = UnixStream::connect(&r.path).await.expect("connect");
    let (rd, mut w) = stream.into_split();
    let req = json!({ "id": 1, "method": "firewall", "params": op });
    w.write_all(format!("{req}\n").as_bytes())
        .await
        .expect("write");
    let mut reply = String::new();
    tokio::time::timeout(
        Duration::from_secs(10),
        BufReader::new(rd).read_line(&mut reply),
    )
    .await
    .expect("in time")
    .expect("read");
    serde_json::from_str(&reply).expect("json")
}

fn result(v: &Value) -> &Value {
    assert!(v["error"].is_null(), "unexpected error: {v}");
    &v["result"]
}

fn code(v: &Value) -> &str {
    v["error"]["code"]
        .as_str()
        .unwrap_or_else(|| panic!("no error in {v}"))
}

#[tokio::test]
async fn the_whole_cycle_over_the_socket() {
    let r = rig("cycle", true).await;
    let cfg = json!({"policy": "new"});

    let v = call(&r, json!({"op": "get"})).await;
    assert_eq!(
        *result(&v),
        json!({"current": null, "pending": null, "waiting": null})
    );

    let v = call(&r, json!({"op": "save", "actor": "armzi", "config": cfg})).await;
    assert_eq!(*result(&v), json!({"ok": true}));
    let v = call(&r, json!({"op": "get"})).await;
    assert_eq!(result(&v)["pending"], cfg);
    assert_eq!(
        r.fake.actual(),
        json!({"policy": "old"}),
        "saving does not touch the system"
    );

    let v = call(&r, json!({"op": "plan"})).await;
    assert_eq!(result(&v)[0]["category"], "firewall");
    assert!(
        result(&v)[0]["lines"][0]
            .as_str()
            .expect("line")
            .starts_with("firewall:")
    );

    let v = call(&r, json!({"op": "apply", "actor": "armzi"})).await;
    let id = result(&v)["id"].as_str().expect("id").to_owned();
    assert_eq!(result(&v)["confirm_within_s"], 90);
    assert_eq!(r.fake.actual(), cfg);
    let v = call(&r, json!({"op": "get"})).await;
    assert_eq!(result(&v)["waiting"]["id"], id.as_str());
    assert!(
        result(&v)["waiting"]["remaining_s"]
            .as_u64()
            .is_some_and(|s| (80..=90).contains(&s))
    );

    // A second apply while one waits, and a wrong id, are refused with stable codes.
    assert_eq!(
        code(&call(&r, json!({"op": "apply", "actor": "armzi"})).await),
        "busy"
    );
    assert_eq!(
        code(&call(&r, json!({"op": "confirm", "actor": "armzi", "id": "nope"})).await),
        "not_pending"
    );

    let v = call(&r, json!({"op": "confirm", "actor": "armzi", "id": id})).await;
    assert_eq!(*result(&v), json!({"ok": true}));
    let v = call(&r, json!({"op": "get"})).await;
    assert_eq!(result(&v)["current"], cfg);
    assert!(result(&v)["pending"].is_null() && result(&v)["waiting"].is_null());
    assert_eq!(r.audit.actions(), ["save firewall", "apply", "confirm"]);
    assert!(
        r.audit.events().iter().all(|e| e.actor == "armzi"),
        "the web user is the actor"
    );
}

#[tokio::test]
async fn rollback_restores_the_system() {
    let r = rig("rollback", true).await;
    call(
        &r,
        json!({"op": "save", "actor": "a", "config": {"policy": "bad"}}),
    )
    .await;
    let v = call(&r, json!({"op": "apply", "actor": "a"})).await;
    let id = result(&v)["id"].as_str().expect("id").to_owned();
    assert_eq!(r.fake.actual(), json!({"policy": "bad"}));
    call(&r, json!({"op": "rollback", "actor": "a", "id": id})).await;
    assert_eq!(r.fake.actual(), json!({"policy": "old"}));
    let v = call(&r, json!({"op": "get"})).await;
    assert!(result(&v)["waiting"].is_null());
    assert!(!result(&v)["pending"].is_null(), "the edit is kept");
    let v = call(&r, json!({"op": "discard", "actor": "a"})).await;
    assert_eq!(*result(&v), json!({"ok": true}));
    let v = call(&r, json!({"op": "get"})).await;
    assert!(result(&v)["pending"].is_null());
}

#[tokio::test]
async fn failures_have_codes_the_frontend_can_translate() {
    let r = rig("errors", true).await;
    assert_eq!(
        code(&call(&r, json!({"op": "apply", "actor": "a"})).await),
        "nothing_pending"
    );

    r.fake.reject_validation("zone wan has no interfaces");
    let v = call(&r, json!({"op": "save", "actor": "a", "config": {"x": 1}})).await;
    assert_eq!(code(&v), "invalid");
    assert_eq!(v["error"]["message_key"], "error.invalid_config");
    assert!(
        v["error"]["detail"]
            .as_str()
            .expect("detail")
            .contains("no interfaces")
    );
    r.fake.clear_failures();

    call(&r, json!({"op": "save", "actor": "a", "config": {"x": 1}})).await;
    r.fake.fail_apply("nft rejected the ruleset");
    let v = call(&r, json!({"op": "apply", "actor": "a"})).await;
    assert_eq!(code(&v), "rolled_back");
    assert_eq!(v["error"]["message_key"], "error.rolled_back");
    assert_eq!(r.fake.actual(), json!({"policy": "old"}), "undone");
}

#[tokio::test]
async fn bad_operations_are_refused_without_touching_anything() {
    let r = rig("badop", true).await;
    for op in [
        json!({"op": "reboot"}),
        json!({"op": "save"}),
        json!({"op": "save", "actor": "a"}),
        json!({}),
    ] {
        assert_eq!(code(&call(&r, op.clone()).await), "bad_params", "{op}");
    }
    assert!(r.audit.events().is_empty());
}

#[tokio::test]
async fn an_agent_without_a_backend_says_so() {
    let r = rig("noengine", false).await;
    let v = call(&r, json!({"op": "get"})).await;
    assert_eq!(code(&v), "firewall_unavailable");
    assert_eq!(v["error"]["message_key"], "error.agent_unavailable");
    assert_eq!(
        code(&call(&r, json!({"op": "apply", "actor": "a"})).await),
        "firewall_unavailable"
    );
}

async fn call_method(r: &Rig, method: &str, params: Value) -> Value {
    let stream = UnixStream::connect(&r.path).await.expect("connect");
    let (rd, mut w) = stream.into_split();
    let req = json!({ "id": 1, "method": method, "params": params });
    w.write_all(format!("{req}\n").as_bytes())
        .await
        .expect("write");
    let mut reply = String::new();
    BufReader::new(rd)
        .read_line(&mut reply)
        .await
        .expect("read");
    serde_json::from_str(&reply).expect("json")
}

#[tokio::test]
async fn audit_notes_from_the_web_server_land_in_the_log_one_line_each() {
    let r = rig("audit-note", true).await;
    let note =
        json!({ "actor": "armzi", "action": "user add", "ok": true, "detail": "alice (Operator)" });
    assert_eq!(
        call_method(&r, "audit", note).await["result"],
        json!({ "ok": true })
    );
    let events = r.audit.events();
    let e = events.last().expect("recorded");
    assert_eq!(
        (e.actor.as_str(), e.action.as_str(), e.ok, e.detail.as_str()),
        ("armzi", "user add", true, "alice (Operator)")
    );
    assert!(e.ts_ms > 0);

    // Text from outside cannot break the one-entry-per-line format or grow without bound.
    let nasty = json!({ "actor": "x\ny", "action": "login\r", "ok": false, "detail": "line1\nline2\t".to_owned() + &"z".repeat(2000) });
    call_method(&r, "audit", nasty).await;
    let e = r.audit.events().pop().expect("recorded");
    assert!(
        ![&e.actor, &e.action, &e.detail]
            .iter()
            .any(|s| s.contains(['\n', '\r', '\t'])),
        "{e:?}"
    );
    assert!(e.detail.chars().count() <= 512);
    assert_eq!(e.actor, "x?y");

    // A malformed note is refused and records nothing.
    let before = r.audit.events().len();
    assert_eq!(
        call_method(&r, "audit", json!({ "actor": "a" })).await["error"]["code"],
        "bad_params"
    );
    assert_eq!(r.audit.events().len(), before);
}
