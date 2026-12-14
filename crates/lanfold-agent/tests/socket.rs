//! The agent socket protocol, over a real unix socket (Linux/unix only).

#![cfg(unix)]

use std::path::PathBuf;
use std::time::Duration;

use lanfold_agent::agent::Agent;
use lanfold_agent::server;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;

struct Sock {
    path: PathBuf,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Sock {
    fn drop(&mut self) {
        self.task.abort();
        let _ = std::fs::remove_dir_all(self.path.parent().expect("parent"));
    }
}

async fn start(name: &str) -> Sock {
    let dir = std::env::temp_dir().join(format!("lanfold-agent-{name}-{}", std::process::id()));
    let path = dir.join("agent.sock");
    let listener = server::bind(&path).await.expect("bind");
    let task = tokio::spawn(server::serve(listener, Agent::new()));
    Sock { path, task }
}

async fn ask(path: &PathBuf, line: &str) -> Value {
    let stream = UnixStream::connect(path).await.expect("connect");
    let (r, mut w) = stream.into_split();
    w.write_all(line.as_bytes()).await.expect("write");
    w.write_all(b"\n").await.expect("write");
    let mut reply = String::new();
    tokio::time::timeout(
        Duration::from_secs(10),
        BufReader::new(r).read_line(&mut reply),
    )
    .await
    .expect("reply in time")
    .expect("read");
    serde_json::from_str(&reply).expect("json reply")
}

#[tokio::test]
async fn socket_is_private_to_owner_and_group() {
    use std::os::unix::fs::PermissionsExt;
    let s = start("perm").await;
    let mode = std::fs::metadata(&s.path)
        .expect("meta")
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o660, "mode {mode:o}");
}

#[tokio::test]
async fn answers_known_methods_and_echoes_the_id() {
    let s = start("methods").await;
    let r = ask(&s.path, &json!({ "id": 41, "method": "host" }).to_string()).await;
    assert_eq!(r["id"], 41);
    assert!(r["error"].is_null(), "{r}");
    assert!(r["result"]["hostname"].is_string());
    assert!(r["result"]["uptime_s"].is_u64());

    let r = ask(
        &s.path,
        &json!({ "id": 1, "method": "metrics", "params": { "since_ms": 0, "limit": 5 } })
            .to_string(),
    )
    .await;
    assert!(r["result"].is_array(), "{r}");
}

#[tokio::test]
async fn refuses_unknown_methods_and_bad_input_without_dying() {
    let s = start("bad").await;
    let r = ask(
        &s.path,
        &json!({ "id": 2, "method": "rm -rf /" }).to_string(),
    )
    .await;
    assert_eq!(r["id"], 2);
    assert_eq!(r["error"]["code"], "unknown_method");

    let r = ask(&s.path, "this is not json").await;
    assert_eq!(r["error"]["code"], "bad_request");

    let r = ask(&s.path, &json!({ "id": 3, "method": "logs", "params": { "source": "system", "unit": "a;b", "level": "all", "range": "1h", "q": "" } }).to_string()).await;
    assert_eq!(r["error"]["code"], "bad_params", "{r}");
    let r = ask(
        &s.path,
        &json!({ "id": 4, "method": "logs", "params": { "nope": 1 } }).to_string(),
    )
    .await;
    assert_eq!(r["error"]["code"], "bad_params", "{r}");

    // Still serving after all of that.
    let r = ask(&s.path, &json!({ "id": 5, "method": "host" }).to_string()).await;
    assert!(r["result"].is_object(), "{r}");
}

#[tokio::test]
async fn refuses_oversized_lines() {
    let s = start("big").await;
    let r = ask(&s.path, &"x".repeat(70 * 1024)).await;
    assert_eq!(r["error"]["code"], "too_large");
}

#[tokio::test]
async fn a_second_agent_does_not_steal_a_live_socket() {
    let s = start("twice").await;
    let err = server::bind(&s.path).await.expect_err("socket in use");
    assert_eq!(err.kind(), std::io::ErrorKind::AddrInUse);
    // The first agent still answers.
    let r = ask(&s.path, &json!({ "id": 1, "method": "host" }).to_string()).await;
    assert!(r["result"].is_object(), "{r}");
}

#[tokio::test]
async fn a_stale_socket_file_is_replaced() {
    let dir = std::env::temp_dir().join(format!("lanfold-agent-stale-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("mkdir");
    let path = dir.join("agent.sock");
    // A crashed agent leaves the file behind with nobody listening.
    drop(tokio::net::UnixListener::bind(&path).expect("first bind"));
    assert!(path.exists());
    let listener = server::bind(&path).await.expect("replaces the stale file");
    drop(listener);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn serves_several_requests_on_one_connection() {
    let s = start("pipeline").await;
    let stream = UnixStream::connect(&s.path).await.expect("connect");
    let (r, mut w) = stream.into_split();
    let mut lines = BufReader::new(r).lines();
    for id in 10..13 {
        w.write_all(format!("{}\n", json!({ "id": id, "method": "platform" })).as_bytes())
            .await
            .expect("write");
        let reply: Value =
            serde_json::from_str(&lines.next_line().await.expect("io").expect("line"))
                .expect("json");
        assert_eq!(reply["id"], id);
        assert!(reply["result"]["os"].is_object(), "{reply}");
    }
}
