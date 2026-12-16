//! End-to-end tests of the HTTP layer against a fake agent.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Method, Request, Response, StatusCode, header};
use futures_util::future::BoxFuture;
use lanfold_proto::api::{ApiError, Role};
use lanfold_web::agent::{AgentApi, unavailable};
use lanfold_web::app::{AppState, router};
use lanfold_web::assets::Assets;
use lanfold_web::users::{UserRecord, UsersFile, hash_password};
use serde_json::{Value, json};
use tower::ServiceExt;

#[derive(Default)]
struct FakeAgent {
    down: AtomicBool,
    /// Every call the server made, as (method, params).
    calls: std::sync::Mutex<Vec<(String, Value)>>,
}

impl FakeAgent {
    /// The audit notes the server sent, as (actor, action, ok, detail).
    fn audit_notes(&self) -> Vec<(String, String, bool, String)> {
        self.calls
            .lock()
            .expect("lock")
            .iter()
            .filter(|(m, _)| m == "audit")
            .map(|(_, p)| {
                let s = |k: &str| p[k].as_str().unwrap_or_default().to_owned();
                (s("actor"), s("action"), p["ok"] == true, s("detail"))
            })
            .collect()
    }

    fn firewall_calls(&self) -> Vec<Value> {
        self.calls_of("firewall")
    }

    fn calls_of(&self, method: &str) -> Vec<Value> {
        self.calls
            .lock()
            .expect("lock")
            .iter()
            .filter(|(m, _)| m == method)
            .map(|(_, p)| p.clone())
            .collect()
    }
}

impl AgentApi for FakeAgent {
    fn call(&self, method: &str, params: Value) -> BoxFuture<'static, Result<Value, ApiError>> {
        let down = self.down.load(Ordering::Relaxed);
        self.calls
            .lock()
            .expect("lock")
            .push((method.to_owned(), params.clone()));
        let method = method.to_owned();
        Box::pin(async move {
            if down {
                return Err(unavailable());
            }
            match method.as_str() {
                "host" => Ok(json!({ "hostname": "gw", "address": "10.0.0.1" })),
                "logs" if params["source"] == "bogus" => {
                    Err(ApiError::new("bad_params", "error.not_found"))
                }
                "logs" => Ok(json!({ "echo": params })),
                "metrics" => Ok(json!([
                    { "t": 1000, "traffic": {}, "load": [0.1, 0.2, 0.3],
                      "conn": { "tcp": 1, "udp": 2, "other": 0 },
                      "wifi": { "signal": 0.0, "noise": 0.0, "bitrate": 0.0 } }
                ])),
                "firewall" if params["op"] == "apply" && params["actor"] == "busy-user" => {
                    Err(ApiError::new("busy", "error.apply_busy"))
                }
                "firewall" if params["op"] == "save" && params["config"]["bad"] == true => {
                    Err(ApiError::new("invalid", "error.invalid_config")
                        .with_detail("zone wan has no interfaces"))
                }
                "firewall" | "network" | "dhcp" | "wifi" | "wan" => Ok(json!({ "echo": params })),
                other => Ok(json!({ "method": other })),
            }
        })
    }
}

struct Harness {
    app: Router,
    agent: Arc<FakeAgent>,
    dir: PathBuf,
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn harness(name: &str) -> Harness {
    let dir = std::env::temp_dir().join(format!("lanfold-http-{name}-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("www/assets")).expect("mkdir");
    std::fs::write(
        dir.join("www/index.html"),
        "<!doctype html><title>app</title>",
    )
    .expect("index");
    std::fs::write(dir.join("www/assets/app-1.js"), "console.log(1)").expect("js");
    std::fs::write(dir.join("secret.txt"), "top secret").expect("secret");
    let user = |name: &str, role| UserRecord {
        name: name.into(),
        role,
        password_hash: hash_password("correct horse").expect("hash"),
        last_login_ms: None,
    };
    let users = UsersFile {
        users: vec![
            user("armzi", Role::Admin),
            user("operator", Role::Operator),
            user("viewer", Role::Viewer),
            user("busy-user", Role::Admin),
        ],
    };
    users.save(&dir.join("users.toml")).expect("users");
    let agent = Arc::new(FakeAgent::default());
    let state = AppState::new(
        agent.clone(),
        dir.join("users.toml"),
        Assets::Dir(dir.join("www")),
        false,
        8080,
    );
    Harness {
        app: router(state),
        agent,
        dir,
    }
}

async fn send(
    app: &Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    csrf: Option<&str>,
    body: Option<Value>,
) -> Response<Body> {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        req = req.header(header::COOKIE, c);
    }
    if let Some(t) = csrf {
        req = req.header("x-csrf-token", t);
    }
    let req = match body {
        Some(b) => req
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string())),
        None => req.body(Body::empty()),
    }
    .expect("request");
    app.clone().oneshot(req).await.expect("response")
}

async fn json_body(res: Response<Body>) -> Value {
    let bytes = to_bytes(res.into_body(), 1 << 20).await.expect("body");
    serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
}

/// Logs in as the admin and returns (cookie header value, csrf token).
async fn login(app: &Router) -> (String, String) {
    login_as(app, "armzi").await
}

async fn login_as(app: &Router, user: &str) -> (String, String) {
    login_as_with(app, user, "correct horse").await
}

async fn login_as_with(app: &Router, user: &str, password: &str) -> (String, String) {
    let res = send(
        app,
        Method::POST,
        "/api/v1/session",
        None,
        None,
        Some(json!({ "username": user, "password": password })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let set = res
        .headers()
        .get(header::SET_COOKIE)
        .expect("set-cookie")
        .to_str()
        .expect("ascii")
        .to_owned();
    let cookie = set.split(';').next().expect("pair").to_owned();
    let body = json_body(res).await;
    (
        cookie,
        body["csrf_token"].as_str().expect("csrf").to_owned(),
    )
}

#[tokio::test]
async fn api_requires_a_session() {
    let h = harness("unauth");
    for uri in [
        "/api/v1/host",
        "/api/v1/overview",
        "/api/v1/logs",
        "/api/v1/nonsense",
        "/api/v1/stream/metrics",
    ] {
        let res = send(&h.app, Method::GET, uri, None, None, None).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{uri}");
        let b = json_body(res).await;
        assert_eq!(b["code"], "unauthenticated");
        assert_eq!(b["message_key"], "error.unauthenticated");
    }
    let res = send(&h.app, Method::GET, "/api/v1/session", None, None, None).await;
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn login_sets_a_hardened_cookie_and_returns_the_session() {
    let h = harness("login");
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/session",
        None,
        None,
        Some(json!({ "username": "armzi", "password": "correct horse" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let cookie = res.headers()[header::SET_COOKIE]
        .to_str()
        .expect("ascii")
        .to_owned();
    assert!(cookie.starts_with("lf_session="), "{cookie}");
    for attr in ["HttpOnly", "SameSite=Strict", "Path=/"] {
        assert!(cookie.contains(attr), "{cookie} lacks {attr}");
    }
    assert!(!cookie.contains("Secure"), "plain HTTP must not set Secure");
    let b = json_body(res).await;
    assert_eq!(
        b["user"],
        json!({ "name": "armzi", "role": "admin", "via": "password" })
    );
    assert_eq!(b["csrf_token"].as_str().map(str::len), Some(64));
}

#[tokio::test]
async fn wrong_credentials_are_refused_without_hinting_which_part() {
    let h = harness("wrong");
    for (u, p) in [
        ("armzi", "nope"),
        ("ghost", "correct horse"),
        ("", ""),
        ("armzi", ""),
    ] {
        let res = send(
            &h.app,
            Method::POST,
            "/api/v1/session",
            None,
            None,
            Some(json!({ "username": u, "password": p })),
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{u}/{p}");
        assert!(res.headers().get(header::SET_COOKIE).is_none());
        assert_eq!(json_body(res).await["code"], "invalid_credentials");
    }
}

#[tokio::test]
async fn five_failures_lock_the_account_even_for_the_right_password() {
    let h = harness("lock");
    let bad = || Some(json!({ "username": "armzi", "password": "bad" }));
    for _ in 0..5 {
        let res = send(&h.app, Method::POST, "/api/v1/session", None, None, bad()).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/session",
        None,
        None,
        Some(json!({ "username": "armzi", "password": "correct horse" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::TOO_MANY_REQUESTS);
    let b = json_body(res).await;
    assert_eq!(b["code"], "locked");
    assert!(
        b["params"]["seconds"]
            .as_u64()
            .is_some_and(|s| (1..=61).contains(&s))
    );
}

#[tokio::test]
async fn session_restores_and_proxies_agent_data() {
    let h = harness("proxy");
    let (cookie, _) = login(&h.app).await;
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/session",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(json_body(res).await["user"]["name"], "armzi");

    for (uri, method) in [
        ("/api/v1/host", "host"),
        ("/api/v1/overview", "overview"),
        ("/api/v1/platform", "platform"),
        ("/api/v1/backends", "backends"),
        ("/api/v1/interfaces", "interfaces"),
        ("/api/v1/processes", "processes"),
    ] {
        let res = send(&h.app, Method::GET, uri, Some(&cookie), None, None).await;
        assert_eq!(res.status(), StatusCode::OK, "{uri}");
        assert_eq!(
            json_body(res).await,
            if method == "host" {
                json!({ "hostname": "gw", "address": "10.0.0.1" })
            } else {
                json!({ "method": method })
            }
        );
    }
}

#[tokio::test]
async fn logs_query_is_validated_and_forwarded() {
    let h = harness("logs");
    let (cookie, _) = login(&h.app).await;
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/logs?source=kernel&unit=ssh&level=warn&range=15m&q=disk%20full",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        json_body(res).await["echo"],
        json!({ "source": "kernel", "unit": "ssh", "level": "warn", "range": "15m", "q": "disk full" })
    );
    // Defaults when nothing is given.
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/logs",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(json_body(res).await["echo"]["range"], "1h");
    // The agent's validation error becomes a 400.
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/logs?source=bogus",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(json_body(res).await["code"], "bad_params");
}

#[tokio::test]
async fn metrics_history_accepts_known_ranges_only() {
    let h = harness("history");
    let (cookie, _) = login(&h.app).await;
    for r in ["1h", "24h", "7d"] {
        let res = send(
            &h.app,
            Method::GET,
            &format!("/api/v1/metrics/history?range={r}"),
            Some(&cookie),
            None,
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK, "{r}");
        assert_eq!(json_body(res).await[0]["t"], 1000);
    }
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/metrics/history?range=1y",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn agent_outage_is_a_503_with_a_translatable_key() {
    let h = harness("down");
    let (cookie, _) = login(&h.app).await;
    h.agent.down.store(true, Ordering::Relaxed);
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/overview",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        json_body(res).await["message_key"],
        "error.agent_unavailable"
    );
    // The login page still works and still shows a host name.
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/login-options",
        None,
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let b = json_body(res).await;
    assert!(b["host"].as_str().is_some_and(|s| !s.is_empty()));
    assert_eq!(b["address"], "");
}

#[tokio::test]
async fn login_options_are_public() {
    let h = harness("options");
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/login-options",
        None,
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        json_body(res).await,
        json!({ "host": "gw", "address": "10.0.0.1:8080" })
    );
}

#[tokio::test]
async fn state_changing_requests_need_the_csrf_token() {
    let h = harness("csrf");
    let (cookie, csrf) = login(&h.app).await;

    let res = send(
        &h.app,
        Method::DELETE,
        "/api/v1/session",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert_eq!(json_body(res).await["code"], "csrf");
    let res = send(
        &h.app,
        Method::DELETE,
        "/api/v1/session",
        Some(&cookie),
        Some("wrong"),
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    // Still signed in after the failed attempts.
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/session",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);

    // A mutating call to a protected route is checked before it is routed.
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/processes/1/signal",
        Some(&cookie),
        None,
        Some(json!({ "signal": "KILL" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert_eq!(json_body(res).await["code"], "csrf");
    // With the token it is refused because the panel is read-only.
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/processes/1/signal",
        Some(&cookie),
        Some(&csrf),
        Some(json!({ "signal": "KILL" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert_eq!(json_body(res).await["code"], "read_only");

    // Logout with the token ends the session and clears the cookie.
    let res = send(
        &h.app,
        Method::DELETE,
        "/api/v1/session",
        Some(&cookie),
        Some(&csrf),
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert!(
        res.headers()[header::SET_COOKIE]
            .to_str()
            .expect("ascii")
            .contains("Max-Age=0")
    );
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/host",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_forged_cookie_is_not_a_session() {
    let h = harness("forged");
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/host",
        Some("lf_session=0000"),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn unknown_api_paths_are_404_once_signed_in() {
    let h = harness("unknown");
    let (cookie, _) = login(&h.app).await;
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/nonsense",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    assert_eq!(json_body(res).await["message_key"], "error.not_found");
}

#[tokio::test]
async fn frontend_is_served_with_spa_fallback_and_no_path_escape() {
    let h = harness("static");
    let res = send(&h.app, Method::GET, "/", None, None, None).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()[header::CONTENT_TYPE], "text/html");
    assert_eq!(res.headers()[header::CACHE_CONTROL], "no-cache");
    assert_eq!(res.headers()["x-content-type-options"], "nosniff");
    assert_eq!(res.headers()["x-frame-options"], "DENY");

    // A client-side route gets the app shell.
    let res = send(&h.app, Method::GET, "/overview", None, None, None).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(json_body(res).await, "<!doctype html><title>app</title>");

    // Hashed assets are cached forever; missing files are real 404s.
    let res = send(&h.app, Method::GET, "/assets/app-1.js", None, None, None).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()[header::CONTENT_TYPE], "text/javascript");
    assert!(
        res.headers()[header::CACHE_CONTROL]
            .to_str()
            .expect("ascii")
            .contains("immutable")
    );
    let res = send(&h.app, Method::GET, "/assets/missing.js", None, None, None).await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);

    // Nothing outside the web root is reachable.
    for uri in [
        "/../secret.txt",
        "/%2e%2e/secret.txt",
        "/assets/../../secret.txt",
        "/..%2fsecret.txt",
    ] {
        let res = send(&h.app, Method::GET, uri, None, None, None).await;
        let body = json_body(res).await;
        assert!(
            !body.to_string().contains("top secret"),
            "{uri} leaked the file"
        );
    }
}

#[tokio::test]
async fn metrics_stream_sends_a_snapshot_then_ends_with_the_session() {
    use futures_util::StreamExt;
    let h = harness("sse");
    let (cookie, csrf) = login(&h.app).await;
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/stream/metrics",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert!(
        res.headers()[header::CONTENT_TYPE]
            .to_str()
            .expect("ascii")
            .starts_with("text/event-stream")
    );
    let mut body = res.into_body().into_data_stream();
    let first = tokio::time::timeout(Duration::from_secs(5), body.next())
        .await
        .expect("snapshot arrives")
        .expect("a chunk")
        .expect("no error");
    let text = String::from_utf8_lossy(&first).into_owned();
    assert!(text.contains("event: snapshot"), "{text}");
    assert!(text.contains("\"tcp\":1"), "{text}");

    // Signing out ends the stream (within one tick) instead of leaking data.
    let res = send(
        &h.app,
        Method::DELETE,
        "/api/v1/session",
        Some(&cookie),
        Some(&csrf),
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let ended = tokio::time::timeout(Duration::from_secs(6), async {
        while let Some(chunk) = body.next().await {
            let t = String::from_utf8_lossy(&chunk.expect("chunk")).into_owned();
            assert!(!t.contains("event: point"), "data after logout: {t}");
        }
    })
    .await;
    assert!(ended.is_ok(), "the stream did not end after logout");
}

// ───────────────────────── firewall ─────────────────────────

#[tokio::test]
async fn firewall_endpoints_need_a_session() {
    let h = harness("fw-unauth");
    for (m, uri) in [
        (Method::GET, "/api/v1/firewall/config"),
        (Method::PUT, "/api/v1/firewall/config"),
        (Method::GET, "/api/v1/firewall/plan"),
        (Method::POST, "/api/v1/firewall/apply"),
        (Method::POST, "/api/v1/firewall/confirm"),
        (Method::POST, "/api/v1/firewall/rollback"),
        (Method::POST, "/api/v1/firewall/discard"),
    ] {
        let res = send(&h.app, m.clone(), uri, None, None, Some(json!({}))).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED, "{m} {uri}");
    }
    assert!(h.agent.firewall_calls().is_empty());
}

#[tokio::test]
async fn admin_changes_reach_the_agent_with_the_users_name() {
    let h = harness("fw-admin");
    let (cookie, csrf) = login(&h.app).await;
    let cfg = json!({ "zones": [], "note": "x" });
    let ok = |res: Response<Body>| {
        assert_eq!(res.status(), StatusCode::OK);
        res
    };
    let get = send(
        &h.app,
        Method::GET,
        "/api/v1/firewall/config",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(json_body(ok(get)).await["echo"], json!({ "op": "get" }));
    let plan = send(
        &h.app,
        Method::GET,
        "/api/v1/firewall/plan",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(json_body(ok(plan)).await["echo"], json!({ "op": "plan" }));
    let save = send(
        &h.app,
        Method::PUT,
        "/api/v1/firewall/config",
        Some(&cookie),
        Some(&csrf),
        Some(cfg.clone()),
    )
    .await;
    assert_eq!(
        json_body(ok(save)).await["echo"],
        json!({ "op": "save", "actor": "armzi", "config": cfg })
    );
    let apply = send(
        &h.app,
        Method::POST,
        "/api/v1/firewall/apply",
        Some(&cookie),
        Some(&csrf),
        Some(json!({})),
    )
    .await;
    assert_eq!(
        json_body(ok(apply)).await["echo"],
        json!({ "op": "apply", "actor": "armzi" })
    );
    let confirm = send(
        &h.app,
        Method::POST,
        "/api/v1/firewall/confirm",
        Some(&cookie),
        Some(&csrf),
        Some(json!({ "id": "abc-1" })),
    )
    .await;
    assert_eq!(
        json_body(ok(confirm)).await["echo"],
        json!({ "op": "confirm", "actor": "armzi", "id": "abc-1" })
    );
    let rollback = send(
        &h.app,
        Method::POST,
        "/api/v1/firewall/rollback",
        Some(&cookie),
        Some(&csrf),
        Some(json!({ "id": "abc-2" })),
    )
    .await;
    assert_eq!(
        json_body(ok(rollback)).await["echo"],
        json!({ "op": "rollback", "actor": "armzi", "id": "abc-2" })
    );
    let discard = send(
        &h.app,
        Method::POST,
        "/api/v1/firewall/discard",
        Some(&cookie),
        Some(&csrf),
        Some(json!({})),
    )
    .await;
    assert_eq!(
        json_body(ok(discard)).await["echo"],
        json!({ "op": "discard", "actor": "armzi" })
    );
    assert_eq!(h.agent.firewall_calls().len(), 7);
}

#[tokio::test]
async fn network_changes_are_admin_only_and_reach_the_network_method() {
    let h = harness("net-roles");
    let any = |m: Method, uri: &'static str| (m, uri);
    for who in ["operator", "viewer"] {
        let (cookie, csrf) = login_as(&h.app, who).await;
        let res = send(
            &h.app,
            Method::GET,
            "/api/v1/network/config",
            Some(&cookie),
            None,
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK, "{who} reads");
        for (m, uri) in [
            any(Method::PUT, "/api/v1/network/config"),
            any(Method::POST, "/api/v1/network/apply"),
            any(Method::POST, "/api/v1/network/confirm"),
            any(Method::POST, "/api/v1/network/rollback"),
            any(Method::POST, "/api/v1/network/discard"),
        ] {
            let body = json!({ "id": "x", "interfaces": [] });
            let res = send(
                &h.app,
                m.clone(),
                uri,
                Some(&cookie),
                Some(&csrf),
                Some(body),
            )
            .await;
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "{who} {m} {uri}");
        }
    }
    assert_eq!(
        h.agent.calls_of("network").len(),
        2,
        "only the two reads got through"
    );

    let (cookie, csrf) = login_as(&h.app, "armzi").await;
    let body = json!({ "interfaces": [{ "name": "eth1", "dhcp": true }] });
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/network/config",
        Some(&cookie),
        Some(&csrf),
        Some(body.clone()),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let sent = h.agent.calls_of("network").pop().expect("a call");
    assert_eq!(sent["op"], "save");
    assert_eq!(sent["actor"], "armzi");
    assert_eq!(sent["config"], body);
    assert!(
        h.agent.firewall_calls().is_empty(),
        "the firewall was not touched"
    );
}

#[tokio::test]
async fn dhcp_changes_need_network_write_and_reach_the_dhcp_method() {
    let h = harness("dhcp-roles");
    for who in ["operator", "viewer"] {
        let (cookie, csrf) = login_as(&h.app, who).await;
        for uri in ["/api/v1/dhcp/config", "/api/v1/dhcp/leases"] {
            let res = send(&h.app, Method::GET, uri, Some(&cookie), None, None).await;
            assert_eq!(res.status(), StatusCode::OK, "{who} reads {uri}");
        }
        for (m, uri) in [
            (Method::PUT, "/api/v1/dhcp/config"),
            (Method::POST, "/api/v1/dhcp/apply"),
            (Method::POST, "/api/v1/dhcp/discard"),
        ] {
            let res = send(
                &h.app,
                m.clone(),
                uri,
                Some(&cookie),
                Some(&csrf),
                Some(json!({ "id": "x" })),
            )
            .await;
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "{who} {m} {uri}");
        }
    }
    assert_eq!(
        h.agent.calls_of("dhcp").len(),
        2,
        "only the two config reads reached the agent"
    );

    let (cookie, csrf) = login_as(&h.app, "armzi").await;
    let body = json!({ "scopes": [] });
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/dhcp/config",
        Some(&cookie),
        Some(&csrf),
        Some(body.clone()),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let sent = h.agent.calls_of("dhcp").pop().expect("a call");
    assert_eq!(
        (sent["op"].as_str(), sent["actor"].as_str()),
        (Some("save"), Some("armzi"))
    );
    assert_eq!(sent["config"], body);
    assert!(h.agent.calls_of("network").is_empty() && h.agent.firewall_calls().is_empty());
}

#[tokio::test]
async fn wifi_changes_need_network_write_and_reach_the_wifi_method() {
    let h = harness("wifi-roles");
    for who in ["operator", "viewer"] {
        let (cookie, csrf) = login_as(&h.app, who).await;
        for uri in ["/api/v1/wifi/config", "/api/v1/wifi/radios"] {
            let res = send(&h.app, Method::GET, uri, Some(&cookie), None, None).await;
            assert_eq!(res.status(), StatusCode::OK, "{who} reads {uri}");
        }
        let res = send(
            &h.app,
            Method::PUT,
            "/api/v1/wifi/config",
            Some(&cookie),
            Some(&csrf),
            Some(json!({ "aps": [] })),
        )
        .await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{who} saves");
    }
    let (cookie, csrf) = login_as(&h.app, "armzi").await;
    let body = json!({ "aps": [] });
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/wifi/config",
        Some(&cookie),
        Some(&csrf),
        Some(body.clone()),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let sent = h.agent.calls_of("wifi").pop().expect("a call");
    assert_eq!(sent["op"], "save");
    assert_eq!(sent["config"], body);
}

#[tokio::test]
async fn plugin_reads_are_open_and_other_calls_need_network_write() {
    let h = harness("plugin-roles");
    let (cookie, csrf) = login_as(&h.app, "viewer").await;
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/plugins",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let call = |m: &str| json!({ "method": m, "params": {} });
    for (m, want) in [
        ("status", StatusCode::OK),
        ("config.get", StatusCode::OK),
        ("config.set", StatusCode::FORBIDDEN),
        ("login.now", StatusCode::FORBIDDEN),
    ] {
        let res = send(
            &h.app,
            Method::POST,
            "/api/v1/plugins/captive-portal/call",
            Some(&cookie),
            Some(&csrf),
            Some(call(m)),
        )
        .await;
        assert_eq!(res.status(), want, "viewer calls {m}");
    }
    let (cookie, csrf) = login_as(&h.app, "armzi").await;
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/plugins/captive-portal/call",
        Some(&cookie),
        Some(&csrf),
        Some(call("config.set")),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let sent = h.agent.calls_of("plugin_call").pop().expect("a call");
    assert_eq!(
        (sent["id"].as_str(), sent["method"].as_str()),
        (Some("captive-portal"), Some("config.set"))
    );
}

#[tokio::test]
async fn scanning_is_open_to_everyone_but_joining_needs_network_write_and_keeps_the_passphrase_out_of_the_audit()
 {
    let h = harness("wifi-join");
    let (cookie, csrf) = login_as(&h.app, "viewer").await;
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/wifi/networks?interface=wlan0",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        h.agent.calls_of("wifi_scan").pop().expect("a scan")["interface"],
        "wlan0"
    );
    let join = json!({ "interface": "wlan0", "ssid": "home", "passphrase": "hunter22x" });
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/wifi/join",
        Some(&cookie),
        Some(&csrf),
        Some(join.clone()),
    )
    .await;
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    assert!(h.agent.calls_of("wifi_join").is_empty());

    let (cookie, csrf) = login_as(&h.app, "armzi").await;
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/wifi/join",
        Some(&cookie),
        Some(&csrf),
        Some(join),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        h.agent.calls_of("wifi_join").pop().expect("a join")["passphrase"],
        "hunter22x"
    );
    let audit = h.agent.calls_of("audit");
    let note = audit
        .iter()
        .find(|n| n["action"] == "wifi.join")
        .expect("an audit note");
    assert_eq!(note["detail"], "wlan0 home");
    assert!(!note.to_string().contains("hunter22x"));
}

#[tokio::test]
async fn only_admins_may_change_the_firewall() {
    let h = harness("fw-roles");
    for who in ["operator", "viewer"] {
        let (cookie, csrf) = login_as(&h.app, who).await;
        // Reading is fine for everyone signed in.
        let res = send(
            &h.app,
            Method::GET,
            "/api/v1/firewall/config",
            Some(&cookie),
            None,
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK, "{who} reads");
        let res = send(
            &h.app,
            Method::GET,
            "/api/v1/firewall/plan",
            Some(&cookie),
            None,
            None,
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK, "{who} plans");
        for (m, uri, body) in [
            (
                Method::PUT,
                "/api/v1/firewall/config",
                json!({ "zones": [] }),
            ),
            (Method::POST, "/api/v1/firewall/apply", json!({})),
            (
                Method::POST,
                "/api/v1/firewall/confirm",
                json!({ "id": "x" }),
            ),
            (
                Method::POST,
                "/api/v1/firewall/rollback",
                json!({ "id": "x" }),
            ),
            (Method::POST, "/api/v1/firewall/discard", json!({})),
        ] {
            let res = send(
                &h.app,
                m.clone(),
                uri,
                Some(&cookie),
                Some(&csrf),
                Some(body),
            )
            .await;
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "{who} {m} {uri}");
            let b = json_body(res).await;
            assert_eq!(
                (b["code"].as_str(), b["message_key"].as_str()),
                (Some("forbidden"), Some("error.forbidden"))
            );
        }
    }
    // Only the two reads reached the agent, for each of the two users.
    assert_eq!(
        h.agent.firewall_calls().len(),
        4,
        "{:?}",
        h.agent.firewall_calls()
    );
    assert!(
        h.agent
            .firewall_calls()
            .iter()
            .all(|c| c["op"] == "get" || c["op"] == "plan")
    );
}

#[tokio::test]
async fn firewall_writes_need_the_csrf_token() {
    let h = harness("fw-csrf");
    let (cookie, _csrf) = login(&h.app).await;
    for (m, uri) in [
        (Method::PUT, "/api/v1/firewall/config"),
        (Method::POST, "/api/v1/firewall/apply"),
        (Method::POST, "/api/v1/firewall/confirm"),
    ] {
        let res = send(
            &h.app,
            m.clone(),
            uri,
            Some(&cookie),
            None,
            Some(json!({ "id": "x" })),
        )
        .await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{m} {uri}");
        assert_eq!(json_body(res).await["code"], "csrf");
    }
    assert!(h.agent.firewall_calls().is_empty(), "nothing got through");
}

#[tokio::test]
async fn engine_errors_become_http_statuses_with_translatable_keys() {
    let h = harness("fw-errors");
    let (cookie, csrf) = login(&h.app).await;
    // The agent rejects an invalid configuration: 422 with the reason as detail.
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/firewall/config",
        Some(&cookie),
        Some(&csrf),
        Some(json!({ "bad": true })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let b = json_body(res).await;
    assert_eq!(
        (b["code"].as_str(), b["message_key"].as_str()),
        (Some("invalid"), Some("error.invalid_config"))
    );
    assert!(
        b["detail"]
            .as_str()
            .is_some_and(|d| d.contains("no interfaces"))
    );
    // Another apply already waiting: 409.
    let (cookie2, csrf2) = login_as(&h.app, "busy-user").await;
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/firewall/apply",
        Some(&cookie2),
        Some(&csrf2),
        Some(json!({})),
    )
    .await;
    assert_eq!(res.status(), StatusCode::CONFLICT);
    assert_eq!(json_body(res).await["message_key"], "error.apply_busy");
    // No agent at all: 503.
    h.agent.down.store(true, Ordering::Relaxed);
    let res = send(
        &h.app,
        Method::GET,
        "/api/v1/firewall/config",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
}

// ───────────────────────── users and roles ─────────────────────────

fn users_toml(h: &Harness) -> std::path::PathBuf {
    h.dir.join("users.toml")
}

async fn get_users(h: &Harness, cookie: &str) -> Response<Body> {
    send(
        &h.app,
        Method::GET,
        "/api/v1/users",
        Some(cookie),
        None,
        None,
    )
    .await
}

async fn wait_for_audit(h: &Harness, action: &str) -> (String, String, bool, String) {
    for _ in 0..100 {
        if let Some(n) = h.agent.audit_notes().into_iter().find(|n| n.1 == action) {
            return n;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("no audit note {action:?}: {:?}", h.agent.audit_notes());
}

#[tokio::test]
async fn only_administrators_manage_users() {
    let h = harness("users-roles");
    assert_eq!(
        send(&h.app, Method::GET, "/api/v1/users", None, None, None)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    for who in ["operator", "viewer"] {
        let (cookie, csrf) = login_as(&h.app, who).await;
        assert_eq!(
            get_users(&h, &cookie).await.status(),
            StatusCode::FORBIDDEN,
            "{who} lists"
        );
        for (m, uri, body) in [
            (
                Method::POST,
                "/api/v1/users",
                json!({ "name": "x", "role": "viewer", "password": "long-enough" }),
            ),
            (
                Method::PUT,
                "/api/v1/users/viewer",
                json!({ "role": "admin" }),
            ),
            (Method::DELETE, "/api/v1/users/viewer", json!({})),
        ] {
            let res = send(
                &h.app,
                m.clone(),
                uri,
                Some(&cookie),
                Some(&csrf),
                Some(body),
            )
            .await;
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "{who} {m} {uri}");
        }
    }
    // Nothing changed, and nothing was recorded as done.
    assert_eq!(
        UsersFile::load(&users_toml(&h)).expect("load").users.len(),
        4
    );
    assert!(
        h.agent
            .audit_notes()
            .iter()
            .all(|n| !n.1.starts_with("user ")),
        "{:?}",
        h.agent.audit_notes()
    );
}

#[tokio::test]
async fn the_users_page_data_has_the_role_table_the_server_enforces() {
    let h = harness("users-list");
    let (cookie, _) = login(&h.app).await;
    let b = json_body(get_users(&h, &cookie).await).await;
    let names: Vec<&str> = b["users"]
        .as_array()
        .expect("users")
        .iter()
        .filter_map(|u| u["name"].as_str())
        .collect();
    assert_eq!(names, ["armzi", "operator", "viewer", "busy-user"]);
    let me = b["users"]
        .as_array()
        .expect("users")
        .iter()
        .find(|u| u["is_self"] == true)
        .expect("self");
    assert_eq!(me["name"], "armzi");
    assert!(me["last_login"].as_str().is_some() || me["last_login"].is_null());
    // The roles table is the one the permission checks use.
    let roles = b["roles"].as_array().expect("roles");
    let perms = |r: &str| -> Vec<String> {
        roles.iter().find(|x| x["role"] == r).expect("role")["permissions"]
            .as_array()
            .expect("perms")
            .iter()
            .map(|p| p.as_str().expect("str").to_owned())
            .collect()
    };
    assert_eq!(
        perms("admin"),
        ["view", "firewall_write", "users_manage", "network_write"]
    );
    assert_eq!(perms("operator"), ["view"]);
    assert_eq!(perms("viewer"), ["view"]);
    // No password hashes ever leave the server.
    assert!(
        !b.to_string().contains("argon2") && !b.to_string().contains("password"),
        "{b}"
    );
}

#[tokio::test]
async fn sign_ins_are_remembered_and_audited() {
    let h = harness("users-login");
    login_as(&h.app, "operator").await;
    let note = wait_for_audit(&h, "login").await;
    assert_eq!((note.0.as_str(), note.2), ("operator", true));
    let (cookie, _) = login(&h.app).await;
    let b = json_body(get_users(&h, &cookie).await).await;
    for _ in 0..50 {
        let b = json_body(get_users(&h, &cookie).await).await;
        if b["users"][1]["last_login"].is_string() {
            let ts = b["users"][1]["last_login"].as_str().expect("ts");
            assert!(ts.ends_with('Z') && ts.len() == 20, "{ts}");
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("last login was never recorded: {b}");
}

#[tokio::test]
async fn failed_sign_ins_are_audited_only_for_real_users() {
    let h = harness("users-failed");
    for name in ["ghost", "nobody", "x"] {
        send(
            &h.app,
            Method::POST,
            "/api/v1/session",
            None,
            None,
            Some(json!({ "username": name, "password": "wrong-password" })),
        )
        .await;
    }
    send(
        &h.app,
        Method::POST,
        "/api/v1/session",
        None,
        None,
        Some(json!({ "username": "viewer", "password": "wrong-password" })),
    )
    .await;
    let note = wait_for_audit(&h, "login failed").await;
    assert_eq!((note.0.as_str(), note.2), ("viewer", false));
    tokio::time::sleep(Duration::from_millis(100)).await;
    let failed: Vec<_> = h
        .agent
        .audit_notes()
        .into_iter()
        .filter(|n| n.1.starts_with("login"))
        .collect();
    assert_eq!(
        failed.len(),
        1,
        "made-up names must not fill the log: {failed:?}"
    );
}

#[tokio::test]
async fn an_administrator_adds_users_who_can_then_sign_in() {
    let h = harness("users-create");
    let (cookie, csrf) = login(&h.app).await;
    let new =
        |name: &str, role: &str, pw: &str| json!({ "name": name, "role": role, "password": pw });
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/users",
        Some(&cookie),
        Some(&csrf),
        Some(new("alice", "operator", "alice-password")),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    let b = json_body(res).await;
    assert!(
        b["users"]
            .as_array()
            .expect("users")
            .iter()
            .any(|u| u["name"] == "alice" && u["role"] == "operator")
    );
    let note = wait_for_audit(&h, "user add").await;
    assert_eq!(
        (note.0.as_str(), note.2, note.3.as_str()),
        ("armzi", true, "alice (Operator)")
    );

    let (c2, _) = login_as_with(&h.app, "alice", "alice-password").await;
    assert_eq!(
        send(
            &h.app,
            Method::GET,
            "/api/v1/session",
            Some(&c2),
            None,
            None
        )
        .await
        .status(),
        StatusCode::OK
    );

    for (body, status, key) in [
        (
            new("alice", "viewer", "another-password"),
            StatusCode::CONFLICT,
            "error.user_exists",
        ),
        (
            new("bad name", "viewer", "another-password"),
            StatusCode::UNPROCESSABLE_ENTITY,
            "error.invalid_username",
        ),
        (
            new("../etc", "viewer", "another-password"),
            StatusCode::UNPROCESSABLE_ENTITY,
            "error.invalid_username",
        ),
        (
            new("bob", "viewer", "short"),
            StatusCode::UNPROCESSABLE_ENTITY,
            "error.weak_password",
        ),
    ] {
        let res = send(
            &h.app,
            Method::POST,
            "/api/v1/users",
            Some(&cookie),
            Some(&csrf),
            Some(body.clone()),
        )
        .await;
        assert_eq!(res.status(), status, "{body}");
        assert_eq!(json_body(res).await["message_key"], key, "{body}");
    }
    assert_eq!(
        UsersFile::load(&users_toml(&h)).expect("load").users.len(),
        5,
        "only alice was added"
    );
}

#[tokio::test]
async fn changing_a_role_takes_effect_on_the_open_session_at_once() {
    let h = harness("users-role");
    let (admin, csrf) = login(&h.app).await;
    let (viewer, _) = login_as(&h.app, "viewer").await;
    assert_eq!(get_users(&h, &viewer).await.status(), StatusCode::FORBIDDEN);

    // Promote the viewer: the session they already have is an administrator's now.
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/users/viewer",
        Some(&admin),
        Some(&csrf),
        Some(json!({ "role": "admin" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    // (The server signs a changed user out; they sign in again as what they now are.)
    assert_eq!(
        send(
            &h.app,
            Method::GET,
            "/api/v1/session",
            Some(&viewer),
            None,
            None
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    let (viewer2, _) = login_as(&h.app, "viewer").await;
    assert_eq!(
        get_users(&h, &viewer2).await.status(),
        StatusCode::OK,
        "now an administrator"
    );
    let note = wait_for_audit(&h, "user change").await;
    assert_eq!(
        (note.0.as_str(), note.3.as_str()),
        ("armzi", "viewer: role Admin")
    );

    // Demote them again and the old session loses the rights immediately.
    send(
        &h.app,
        Method::PUT,
        "/api/v1/users/viewer",
        Some(&admin),
        Some(&csrf),
        Some(json!({ "role": "viewer" })),
    )
    .await;
    assert_eq!(
        get_users(&h, &viewer2).await.status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn the_last_administrator_stays() {
    let h = harness("users-last");
    let (admin, csrf) = login(&h.app).await;
    // Two administrators (armzi, busy-user): one may go.
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/users/busy-user",
        Some(&admin),
        Some(&csrf),
        Some(json!({ "role": "viewer" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    // Now armzi is the only one.
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/users/armzi",
        Some(&admin),
        Some(&csrf),
        Some(json!({ "role": "viewer" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::CONFLICT);
    assert_eq!(json_body(res).await["message_key"], "error.last_admin");
    let note = h
        .agent
        .audit_notes()
        .into_iter()
        .rfind(|n| n.1 == "user change")
        .expect("note");
    assert!(!note.2, "the refused change is audited as not ok: {note:?}");
    // Still an administrator, still signed in.
    assert_eq!(get_users(&h, &admin).await.status(), StatusCode::OK);
    // And nobody removes their own account.
    let res = send(
        &h.app,
        Method::DELETE,
        "/api/v1/users/armzi",
        Some(&admin),
        Some(&csrf),
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::CONFLICT);
    assert_eq!(json_body(res).await["message_key"], "error.self_delete");
}

#[tokio::test]
async fn removing_a_user_signs_them_out_and_keeps_the_others() {
    let h = harness("users-remove");
    let (admin, csrf) = login(&h.app).await;
    let (op, _) = login_as(&h.app, "operator").await;
    let res = send(
        &h.app,
        Method::DELETE,
        "/api/v1/users/operator",
        Some(&admin),
        Some(&csrf),
        None,
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        send(&h.app, Method::GET, "/api/v1/host", Some(&op), None, None)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let res = send(
        &h.app,
        Method::POST,
        "/api/v1/session",
        None,
        None,
        Some(json!({ "username": "operator", "password": "correct horse" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        send(
            &h.app,
            Method::DELETE,
            "/api/v1/users/operator",
            Some(&admin),
            Some(&csrf),
            None
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    assert!(
        UsersFile::load(&users_toml(&h))
            .expect("load")
            .users
            .iter()
            .any(|u| u.name == "viewer")
    );
    assert_eq!(wait_for_audit(&h, "user remove").await.3, "operator");
}

#[tokio::test]
async fn an_administrator_resets_a_password_and_the_user_is_signed_out() {
    let h = harness("users-reset");
    let (admin, csrf) = login(&h.app).await;
    let (viewer, _) = login_as(&h.app, "viewer").await;
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/users/viewer",
        Some(&admin),
        Some(&csrf),
        Some(json!({ "password": "brand-new-pass" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        send(
            &h.app,
            Method::GET,
            "/api/v1/session",
            Some(&viewer),
            None,
            None
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    let old = send(
        &h.app,
        Method::POST,
        "/api/v1/session",
        None,
        None,
        Some(json!({ "username": "viewer", "password": "correct horse" })),
    )
    .await;
    assert_eq!(old.status(), StatusCode::UNAUTHORIZED);
    login_as_with(&h.app, "viewer", "brand-new-pass").await;
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/users/viewer",
        Some(&admin),
        Some(&csrf),
        Some(json!({ "password": "short" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/users/viewer",
        Some(&admin),
        Some(&csrf),
        Some(json!({})),
    )
    .await;
    assert_eq!(
        res.status(),
        StatusCode::UNPROCESSABLE_ENTITY,
        "nothing to change"
    );
    let res = send(
        &h.app,
        Method::PUT,
        "/api/v1/users/ghost",
        Some(&admin),
        Some(&csrf),
        Some(json!({ "role": "viewer" })),
    )
    .await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn everyone_can_change_their_own_password_if_they_know_the_current_one() {
    let h = harness("users-own");
    let (a, csrf) = login_as(&h.app, "operator").await;
    let (other, _) = login_as(&h.app, "operator").await; // a second session of the same user
    let put = |body: Value| {
        let (app, a, csrf) = (h.app.clone(), a.clone(), csrf.clone());
        async move {
            send(
                &app,
                Method::PUT,
                "/api/v1/session/password",
                Some(&a),
                Some(&csrf),
                Some(body),
            )
            .await
        }
    };
    let res = put(json!({ "current": "correct horse", "new": "my-new-password" })).await;
    assert_eq!(res.status(), StatusCode::OK);
    // The session that made the change stays; the other one is signed out.
    assert_eq!(
        send(&h.app, Method::GET, "/api/v1/session", Some(&a), None, None)
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        send(
            &h.app,
            Method::GET,
            "/api/v1/session",
            Some(&other),
            None,
            None
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    login_as_with(&h.app, "operator", "my-new-password").await;
    assert_eq!(wait_for_audit(&h, "password change").await.0, "operator");

    // A short new password, then wrong current passwords: refused, counted, and eventually locked.
    let res = put(json!({ "current": "my-new-password", "new": "short" })).await;
    assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
    for _ in 0..5 {
        let res = put(json!({ "current": "not it", "new": "another-password" })).await;
        assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(json_body(res).await["message_key"], "error.wrong_password");
    }
    let res = put(json!({ "current": "my-new-password", "new": "another-password" })).await;
    assert_eq!(
        res.status(),
        StatusCode::TOO_MANY_REQUESTS,
        "a hijacked session cannot guess forever"
    );
}

#[tokio::test]
async fn users_changes_need_the_csrf_token() {
    let h = harness("users-csrf");
    let (admin, _csrf) = login(&h.app).await;
    for (m, uri) in [
        (Method::POST, "/api/v1/users"),
        (Method::PUT, "/api/v1/users/viewer"),
        (Method::DELETE, "/api/v1/users/viewer"),
        (Method::PUT, "/api/v1/session/password"),
    ] {
        let res = send(
            &h.app,
            m.clone(),
            uri,
            Some(&admin),
            None,
            Some(json!({ "role": "admin" })),
        )
        .await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{m} {uri}");
        assert_eq!(json_body(res).await["code"], "csrf");
    }
    assert_eq!(
        UsersFile::load(&users_toml(&h)).expect("load").users.len(),
        4
    );
}

#[tokio::test]
async fn an_edit_made_outside_the_server_reaches_open_sessions() {
    let h = harness("users-outside");
    let (viewer, _) = login_as(&h.app, "viewer").await;
    let (op, _) = login_as(&h.app, "operator").await;
    assert_eq!(get_users(&h, &viewer).await.status(), StatusCode::FORBIDDEN);

    // Recording a login happens in the background; let both finish so one cannot
    // write the file back over the edit below.
    for _ in 0..200 {
        let f = UsersFile::load(&users_toml(&h)).expect("load");
        if ["viewer", "operator"]
            .iter()
            .all(|n| f.get(n).is_some_and(|u| u.last_login_ms.is_some()))
        {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }

    // `lanfold-web user add` (or an editor) changes the file while the server runs.
    let mut f = UsersFile::load(&users_toml(&h)).expect("load");
    f.set_role("viewer", lanfold_proto::api::Role::Admin)
        .expect("promote");
    f.users.retain(|u| u.name != "operator");
    f.save(&users_toml(&h)).expect("save");

    assert_eq!(
        get_users(&h, &viewer).await.status(),
        StatusCode::OK,
        "promoted without signing in again"
    );
    assert_eq!(
        send(&h.app, Method::GET, "/api/v1/host", Some(&op), None, None)
            .await
            .status(),
        StatusCode::UNAUTHORIZED,
        "removed users are signed out"
    );
}
