//! The HTTP application: `/api/v1`, sessions, CSRF and the frontend.

use std::convert::Infallible;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::extract::{Query, Request, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, COOKIE, SET_COOKIE};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Extension, Json, Router};
use futures_util::stream::{self, Stream, StreamExt};
use lanfold_proto::api::{
    ApiError, AuditNote, LoginOptions, LoginVia, MetricPoint, Permission, Session, SessionUser,
};
use lanfold_proto::rpc::{FirewallOp, LogQuery, MetricsQuery, method};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::agent::{AgentApi, unavailable};
use crate::assets::Assets;
use crate::auth::{self, Active, LoginLimiter, Sessions};
use crate::users::{RoleCache, UsersFile};

const CSRF_HEADER: &str = "x-csrf-token";
/// Points sent when a realtime stream starts: three minutes at one per 2 s.
const STREAM_SNAPSHOT: usize = 90;
const STREAM_EVERY: Duration = Duration::from_secs(2);

mod users_api;

#[derive(Clone)]
pub struct AppState(Arc<Inner>);

impl std::fmt::Debug for AppState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppState").finish_non_exhaustive()
    }
}

struct Inner {
    agent: Arc<dyn AgentApi>,
    users_file: PathBuf,
    roles: RoleCache,
    /// One writer at a time to the users file (the Users page, last-login updates).
    users_lock: std::sync::Mutex<()>,
    sessions: Sessions,
    limiter: LoginLimiter,
    secure_cookie: bool,
    port: u16,
    assets: Assets,
}

impl AppState {
    pub fn new(
        agent: Arc<dyn AgentApi>,
        users_file: PathBuf,
        assets: Assets,
        secure_cookie: bool,
        port: u16,
    ) -> Self {
        Self(Arc::new(Inner {
            agent,
            users_file,
            roles: RoleCache::default(),
            users_lock: std::sync::Mutex::new(()),
            sessions: Sessions::default(),
            limiter: LoginLimiter::default(),
            secure_cookie,
            port,
            assets,
        }))
    }
}

/// An API error with the HTTP status it is sent with.
struct Failure(StatusCode, ApiError);

impl Failure {
    fn new(status: StatusCode, code: &str, key: &str) -> Self {
        Self(status, ApiError::new(code, key))
    }
}

impl From<ApiError> for Failure {
    fn from(e: ApiError) -> Self {
        let status = match e.code.as_str() {
            "bad_params" => StatusCode::BAD_REQUEST,
            "unknown_method" => StatusCode::NOT_FOUND,
            "agent_unavailable" | "logs_unavailable" | "firewall_unavailable" => {
                StatusCode::SERVICE_UNAVAILABLE
            }
            "busy" | "nothing_pending" | "not_pending" | "rolled_back" => StatusCode::CONFLICT,
            "invalid" => StatusCode::UNPROCESSABLE_ENTITY,
            "backend_failed" => StatusCode::BAD_GATEWAY,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self(status, e)
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}

fn unauthenticated() -> Failure {
    Failure::new(
        StatusCode::UNAUTHORIZED,
        "unauthenticated",
        "error.unauthenticated",
    )
}

fn not_found() -> Failure {
    Failure::new(StatusCode::NOT_FOUND, "not_found", "error.not_found")
}

pub fn router(state: AppState) -> Router {
    let public = Router::new()
        .route("/login-options", get(login_options))
        .route(
            "/session",
            get(session_get).post(session_login).delete(session_logout),
        );

    let protected = Router::new()
        .route("/host", get(|s| proxy(s, method::HOST)))
        .route("/overview", get(|s| proxy(s, method::OVERVIEW)))
        .route("/platform", get(|s| proxy(s, method::PLATFORM)))
        .route("/backends", get(|s| proxy(s, method::BACKENDS)))
        .route("/interfaces", get(|s| proxy(s, method::INTERFACES)))
        .route("/processes", get(|s| proxy(s, method::PROCESSES)))
        .route("/logs", get(logs))
        .route("/metrics/history", get(metrics_history))
        .route("/stream/metrics", get(stream_metrics))
        .route(
            "/firewall/config",
            get(changes_get::<FIREWALL>).put(changes_save::<FIREWALL>),
        )
        .route("/firewall/plan", get(changes_plan::<FIREWALL>))
        .route("/firewall/apply", post(changes_apply::<FIREWALL>))
        .route("/firewall/confirm", post(changes_confirm::<FIREWALL>))
        .route("/firewall/rollback", post(changes_rollback::<FIREWALL>))
        .route("/firewall/discard", post(changes_discard::<FIREWALL>))
        .route(
            "/network/config",
            get(changes_get::<NETWORK>).put(changes_save::<NETWORK>),
        )
        .route("/network/plan", get(changes_plan::<NETWORK>))
        .route("/network/apply", post(changes_apply::<NETWORK>))
        .route("/network/confirm", post(changes_confirm::<NETWORK>))
        .route("/network/rollback", post(changes_rollback::<NETWORK>))
        .route("/network/discard", post(changes_discard::<NETWORK>))
        .route(
            "/dhcp/config",
            get(changes_get::<DHCP>).put(changes_save::<DHCP>),
        )
        .route("/dhcp/plan", get(changes_plan::<DHCP>))
        .route("/dhcp/apply", post(changes_apply::<DHCP>))
        .route("/dhcp/confirm", post(changes_confirm::<DHCP>))
        .route("/dhcp/rollback", post(changes_rollback::<DHCP>))
        .route("/dhcp/discard", post(changes_discard::<DHCP>))
        .route("/dhcp/leases", get(|s| proxy(s, method::DHCP_LEASES)))
        .route(
            "/wifi/config",
            get(changes_get::<WIFI>).put(changes_save::<WIFI>),
        )
        .route("/wifi/plan", get(changes_plan::<WIFI>))
        .route("/wifi/apply", post(changes_apply::<WIFI>))
        .route("/wifi/confirm", post(changes_confirm::<WIFI>))
        .route("/wifi/rollback", post(changes_rollback::<WIFI>))
        .route("/wifi/discard", post(changes_discard::<WIFI>))
        .route(
            "/wan/config",
            get(changes_get::<WAN>).put(changes_save::<WAN>),
        )
        .route("/wan/plan", get(changes_plan::<WAN>))
        .route("/wan/apply", post(changes_apply::<WAN>))
        .route("/wan/confirm", post(changes_confirm::<WAN>))
        .route("/wan/rollback", post(changes_rollback::<WAN>))
        .route("/wan/discard", post(changes_discard::<WAN>))
        .route("/wan/status", get(|s| proxy(s, method::WAN_STATUS)))
        .route("/plugins", get(|s| proxy(s, method::PLUGINS)))
        .route("/plugins/{id}/call", post(plugin_call))
        .route("/wifi/radios", get(|s| proxy(s, method::WIFI_RADIOS)))
        .route("/wifi/networks", get(wifi_networks))
        .route("/wifi/join", post(wifi_join))
        .route("/users", get(users_api::list).post(users_api::create))
        .route(
            "/users/{name}",
            put(users_api::change).delete(users_api::remove),
        )
        .route("/session/password", put(users_api::change_own_password))
        // The panel is read-only until the write path (M3) exists.
        .route(
            "/processes/{pid}/signal",
            post(|| async { Failure::new(StatusCode::FORBIDDEN, "read_only", "error.forbidden") }),
        )
        .fallback(|| async { not_found() })
        .layer(middleware::from_fn_with_state(
            state.clone(),
            require_session,
        ));

    Router::new()
        .nest("/api/v1", public.merge(protected))
        .fallback(static_files)
        .layer(middleware::map_response(security_headers))
        .with_state(state)
}

async fn security_headers(mut res: Response) -> Response {
    let h = res.headers_mut();
    for (k, v) in [
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "same-origin"),
    ] {
        h.insert(HeaderName::from_static(k), HeaderValue::from_static(v));
    }
    res
}

// ───────────────────────── sessions ─────────────────────────

fn token_of(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(COOKIE)?.to_str().ok()?;
    auth::cookie_value(raw, auth::COOKIE).map(str::to_owned)
}

fn session_cookie(state: &AppState, value: &str, max_age: u64) -> HeaderValue {
    let secure = if state.0.secure_cookie {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "{}={value}; HttpOnly; SameSite=Strict; Path=/; Max-Age={max_age}{secure}",
        auth::COOKIE
    ))
    .unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn csrf_ok(headers: &HeaderMap, active: &Active) -> bool {
    headers
        .get(CSRF_HEADER)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| auth::constant_time_eq(v, &active.csrf))
}

/// The session for a token, brought up to date with the users file: a user who
/// was removed is signed out, and one whose role changed gets the new role.
fn live(inner: &Inner, token: &str) -> Option<Active> {
    let active = inner.sessions.touch(token)?;
    match inner.roles.role_of(&inner.users_file, &active.user.name) {
        None => {
            inner.sessions.remove(token);
            None
        }
        Some(role) if role != active.user.role => inner.sessions.set_role(token, role),
        Some(_) => Some(active),
    }
}

async fn require_session(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    let Some(active) = token_of(req.headers()).and_then(|t| live(&state.0, &t)) else {
        return unauthenticated().into_response();
    };
    if !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS)
        && !csrf_ok(req.headers(), &active)
    {
        return Failure::new(StatusCode::FORBIDDEN, "csrf", "error.csrf").into_response();
    }
    req.extensions_mut().insert(active);
    next.run(req).await
}

fn session_body(active: &Active) -> Session {
    Session {
        user: active.user.clone(),
        csrf_token: active.csrf.clone(),
    }
}

async fn session_get(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Session>, Failure> {
    let active = token_of(&headers)
        .and_then(|t| live(&state.0, &t))
        .ok_or_else(unauthenticated)?;
    Ok(Json(session_body(&active)))
}

#[derive(Deserialize)]
struct LoginBody {
    username: String,
    password: String,
}

async fn session_login(
    State(state): State<AppState>,
    Json(body): Json<LoginBody>,
) -> Result<Response, Failure> {
    let invalid = || {
        Failure::new(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "error.invalid_credentials",
        )
    };
    let name = body.username.trim().to_owned();
    if name.is_empty() || body.password.is_empty() || name.len() > 64 || body.password.len() > 1024
    {
        return Err(invalid());
    }
    if let Err(seconds) = state.0.limiter.check(&name) {
        return Err(Failure(
            StatusCode::TOO_MANY_REQUESTS,
            ApiError::new("locked", "error.locked").with_param("seconds", seconds),
        ));
    }

    let path = state.0.users_file.clone();
    let password = body.password;
    let who = name.clone();
    // argon2 is deliberately slow: keep it off the async threads.
    let verified = tokio::task::spawn_blocking(move || {
        UsersFile::load(&path).map(|f| {
            (
                f.verify(&who, &password).map(|u| u.role),
                f.get(&who).is_some(),
            )
        })
    })
    .await
    .map_err(|_| Failure::from(unavailable()))?
    .map_err(|e| {
        Failure::from(
            ApiError::new("users_unreadable", "error.agent_unavailable").with_detail(e.to_string()),
        )
    })?;

    let (verified, exists) = verified;
    let Some(role) = verified else {
        state.0.limiter.failure(&name);
        // Only for names that exist: a stream of made-up names must not fill the log.
        if exists {
            let locked = state.0.limiter.check(&name).is_err();
            audit_later(
                &state,
                &name,
                if locked {
                    "login locked"
                } else {
                    "login failed"
                },
                false,
                "wrong password",
            );
        }
        return Err(invalid());
    };
    state.0.limiter.success(&name);
    record_login(&state, &name);
    audit_later(&state, &name, "login", true, "");
    let (token, active) = state
        .0
        .sessions
        .create(SessionUser {
            name,
            role,
            via: LoginVia::Password,
        })
        .map_err(|e| {
            Failure::from(
                ApiError::new("internal", "error.agent_unavailable").with_detail(e.to_string()),
            )
        })?;

    let mut res = Json(session_body(&active)).into_response();
    res.headers_mut().insert(
        SET_COOKIE,
        session_cookie(&state, &token, auth::IDLE_TIMEOUT.as_secs()),
    );
    Ok(res)
}

async fn session_logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, Failure> {
    let token = token_of(&headers).ok_or_else(unauthenticated)?;
    let active = live(&state.0, &token).ok_or_else(unauthenticated)?;
    if !csrf_ok(&headers, &active) {
        return Err(Failure::new(StatusCode::FORBIDDEN, "csrf", "error.csrf"));
    }
    state.0.sessions.remove(&token);
    let mut res = Json(json!({ "ok": true })).into_response();
    res.headers_mut()
        .insert(SET_COOKIE, session_cookie(&state, "", 0));
    Ok(res)
}

async fn login_options(State(state): State<AppState>) -> Json<LoginOptions> {
    let host = state.0.agent.call(method::HOST, Value::Null).await.ok();
    let text = |k: &str| {
        host.as_ref()
            .and_then(|h| h.get(k))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    let hostname = text("hostname")
        .or_else(|| {
            std::fs::read_to_string("/proc/sys/kernel/hostname")
                .ok()
                .map(|s| s.trim().to_owned())
        })
        .unwrap_or_else(|| "lanfold".to_owned());
    let address = text("address")
        .filter(|a| !a.is_empty())
        .map(|a| format!("{a}:{}", state.0.port))
        .unwrap_or_default();
    Json(LoginOptions {
        host: hostname,
        address,
    })
}

// ───────────────────────── data ─────────────────────────

async fn proxy(State(state): State<AppState>, name: &'static str) -> Result<Json<Value>, Failure> {
    Ok(Json(state.0.agent.call(name, Value::Null).await?))
}

#[derive(Deserialize)]
struct NetworksQuery {
    interface: String,
}

/// Scanning only looks around, so anyone signed in may do it.
async fn wifi_networks(
    State(state): State<AppState>,
    Query(q): Query<NetworksQuery>,
) -> Result<Json<Value>, Failure> {
    let params = serde_json::json!({"interface": q.interface});
    Ok(Json(state.0.agent.call(method::WIFI_SCAN, params).await?))
}

/// Joining a network changes the machine's uplink, so it needs permission to change the network.
/// The passphrase goes to the agent and nowhere else: not into the audit log, not back to the client.
async fn wifi_join(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    Json(req): Json<lanfold_proto::wifi::JoinRequest>,
) -> Result<Json<Value>, Failure> {
    require(&who, Permission::NetworkWrite)?;
    let detail = format!("{} {}", req.interface, req.ssid);
    let params = serde_json::to_value(&req).map_err(|e| {
        Failure(
            StatusCode::BAD_REQUEST,
            ApiError::new("bad_params", "error.not_found").with_detail(e.to_string()),
        )
    })?;
    let result = state.0.agent.call(method::WIFI_JOIN, params).await;
    audit_now(&state, &who.user.name, "wifi.join", result.is_ok(), detail).await;
    Ok(Json(result?))
}

#[derive(Deserialize)]
struct PluginCall {
    method: String,
    #[serde(default)]
    params: Value,
}

/// Plugins name their own methods. By convention `status`, `plugin.ui`, `plugin.i18n` and `*.get` only read, so anyone
/// signed in may call them; everything else needs permission to change the network.
async fn plugin_call(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    axum::extract::Path(id): axum::extract::Path<String>,
    Json(call): Json<PluginCall>,
) -> Result<Json<Value>, Failure> {
    let reads = matches!(call.method.as_str(), "status" | "plugin.ui" | "plugin.i18n")
        || call.method.ends_with(".get");
    if !reads {
        require(&who, Permission::NetworkWrite)?;
    }
    let params = serde_json::json!({"id": id, "method": call.method, "params": call.params});
    Ok(Json(state.0.agent.call(method::PLUGIN_CALL, params).await?))
}

#[derive(Deserialize)]
struct LogParams {
    source: Option<String>,
    unit: Option<String>,
    level: Option<String>,
    range: Option<String>,
    q: Option<String>,
}

async fn logs(
    State(state): State<AppState>,
    Query(p): Query<LogParams>,
) -> Result<Json<Value>, Failure> {
    let q = LogQuery {
        source: p.source.unwrap_or_else(|| "system".to_owned()),
        unit: p.unit.unwrap_or_else(|| "all".to_owned()),
        level: p.level.unwrap_or_else(|| "all".to_owned()),
        range: p.range.unwrap_or_else(|| "1h".to_owned()),
        q: p.q.unwrap_or_default().chars().take(200).collect(),
    };
    let params = serde_json::to_value(q).map_err(|_| Failure::from(unavailable()))?;
    Ok(Json(state.0.agent.call(method::LOGS, params).await?))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0))
}

#[derive(Deserialize)]
struct HistoryParams {
    range: Option<String>,
}

/// The agent keeps the last hour in memory; longer ranges return what it has
/// until metrics are persisted (a later milestone).
async fn metrics_history(
    State(state): State<AppState>,
    Query(p): Query<HistoryParams>,
) -> Result<Json<Value>, Failure> {
    let span_ms: u64 = match p.range.as_deref().unwrap_or("1h") {
        "1h" => 3_600_000,
        "24h" => 86_400_000,
        "7d" => 604_800_000,
        _ => {
            return Err(Failure::new(
                StatusCode::BAD_REQUEST,
                "bad_params",
                "error.not_found",
            ));
        }
    };
    let params = serde_json::to_value(MetricsQuery {
        since_ms: now_ms().saturating_sub(span_ms),
        limit: 100_000,
    })
    .map_err(|_| Failure::from(unavailable()))?;
    Ok(Json(state.0.agent.call(method::METRICS, params).await?))
}

/// Server-sent events: a `snapshot` of the recent points, then one `point`
/// event per new sample. The stream ends when the session does.
async fn stream_metrics(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let token = token_of(&headers).unwrap_or_default();
    let agent = Arc::clone(&state.0.agent);
    let st = Arc::clone(&state.0);

    let fetch = move |since_ms: u64, limit: usize| {
        let agent = Arc::clone(&agent);
        async move {
            let params = serde_json::to_value(MetricsQuery { since_ms, limit }).ok()?;
            let v = agent.call(method::METRICS, params).await.ok()?;
            serde_json::from_value::<Vec<MetricPoint>>(v).ok()
        }
    };

    // State: (last point time, whether the snapshot was sent).
    let events = stream::unfold((0u64, false), move |(last, sent)| {
        let fetch = fetch.clone();
        let st = Arc::clone(&st);
        let token = token.clone();
        async move {
            if sent {
                tokio::time::sleep(STREAM_EVERY).await;
            }
            // Signed out or expired: end the stream; the client reconnects and gets a 401.
            live(&st, &token)?;
            let (events, last) = if sent {
                let points = fetch(last, 10).await.unwrap_or_default();
                let last = points.last().map_or(last, |p| p.t);
                let ev: Vec<Event> = points
                    .iter()
                    .filter_map(|p| Event::default().event("point").json_data(p).ok())
                    .collect();
                (ev, last)
            } else {
                let points = fetch(0, STREAM_SNAPSHOT).await.unwrap_or_default();
                let last = points.last().map_or(0, |p| p.t);
                let ev = Event::default()
                    .event("snapshot")
                    .json_data(&points)
                    .into_iter()
                    .collect();
                (ev, last)
            };
            Some((stream::iter(events.into_iter().map(Ok)), (last, true)))
        }
    })
    .flatten();

    Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
}

// ───────────────────────── firewall ─────────────────────────

/// Whether the user's role allows `permission`; otherwise a 403 the frontend can show.
fn require(who: &Active, permission: Permission) -> Result<(), Failure> {
    if who.user.role.allows(permission) {
        Ok(())
    } else {
        Err(Failure::new(
            StatusCode::FORBIDDEN,
            "forbidden",
            "error.forbidden",
        ))
    }
}

/// The firewall, the network and DHCP/DNS share one apply engine, so they share
/// handlers: `CAT` picks the agent method and the permission.
const FIREWALL: u8 = 0;
const NETWORK: u8 = 1;
const DHCP: u8 = 2;
const WIFI: u8 = 3;
const WAN: u8 = 4;

async fn changes_call<const CAT: u8>(
    state: &AppState,
    op: FirewallOp,
) -> Result<Json<Value>, Failure> {
    let params = serde_json::to_value(op).map_err(|_| Failure::from(unavailable()))?;
    let name = match CAT {
        NETWORK => method::NETWORK,
        DHCP => method::DHCP,
        WIFI => method::WIFI,
        WAN => method::WAN,
        _ => method::FIREWALL,
    };
    Ok(Json(state.0.agent.call(name, params).await?))
}

/// DHCP, DNS and Wi-Fi are network configuration: they need the same permission.
fn write_permission(cat: u8) -> Permission {
    if cat == FIREWALL {
        Permission::FirewallWrite
    } else {
        Permission::NetworkWrite
    }
}

async fn changes_get<const CAT: u8>(State(state): State<AppState>) -> Result<Json<Value>, Failure> {
    changes_call::<CAT>(&state, FirewallOp::Get).await
}

async fn changes_plan<const CAT: u8>(
    State(state): State<AppState>,
) -> Result<Json<Value>, Failure> {
    changes_call::<CAT>(&state, FirewallOp::Plan).await
}

async fn changes_save<const CAT: u8>(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    Json(config): Json<Value>,
) -> Result<Json<Value>, Failure> {
    require(&who, write_permission(CAT))?;
    let actor = who.user.name;
    changes_call::<CAT>(&state, FirewallOp::Save { actor, config }).await
}

async fn changes_apply<const CAT: u8>(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
) -> Result<Json<Value>, Failure> {
    require(&who, write_permission(CAT))?;
    changes_call::<CAT>(
        &state,
        FirewallOp::Apply {
            actor: who.user.name,
        },
    )
    .await
}

async fn changes_discard<const CAT: u8>(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
) -> Result<Json<Value>, Failure> {
    require(&who, write_permission(CAT))?;
    changes_call::<CAT>(
        &state,
        FirewallOp::Discard {
            actor: who.user.name,
        },
    )
    .await
}

#[derive(Deserialize)]
struct IdBody {
    id: String,
}

async fn changes_confirm<const CAT: u8>(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    Json(body): Json<IdBody>,
) -> Result<Json<Value>, Failure> {
    require(&who, write_permission(CAT))?;
    let (actor, id) = (who.user.name, body.id);
    changes_call::<CAT>(&state, FirewallOp::Confirm { actor, id }).await
}

async fn changes_rollback<const CAT: u8>(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    Json(body): Json<IdBody>,
) -> Result<Json<Value>, Failure> {
    require(&who, write_permission(CAT))?;
    let (actor, id) = (who.user.name, body.id);
    changes_call::<CAT>(&state, FirewallOp::Rollback { actor, id }).await
}

// ───────────────────────── audit and last login ─────────────────────────

fn audit_note(actor: &str, action: &str, ok: bool, detail: impl Into<String>) -> Option<Value> {
    serde_json::to_value(AuditNote {
        actor: actor.to_owned(),
        action: action.to_owned(),
        ok,
        detail: detail.into(),
    })
    .ok()
}

/// Waits for the agent to take the note. A note that cannot be delivered is
/// reported on stderr, not hidden, but does not undo the change it is about.
async fn audit_now(
    state: &AppState,
    actor: &str,
    action: &str,
    ok: bool,
    detail: impl Into<String>,
) {
    let Some(params) = audit_note(actor, action, ok, detail) else {
        return;
    };
    if let Err(e) = state.0.agent.call(method::AUDIT, params).await {
        eprintln!(
            "lanfold-web: could not record {action:?} in the audit log: {}",
            e.code
        );
    }
}

/// The same, without making the caller wait (sign-ins).
fn audit_later(state: &AppState, actor: &str, action: &str, ok: bool, detail: &str) {
    let Some(params) = audit_note(actor, action, ok, detail) else {
        return;
    };
    let (agent, action) = (Arc::clone(&state.0.agent), action.to_owned());
    tokio::spawn(async move {
        if let Err(e) = agent.call(method::AUDIT, params).await {
            eprintln!(
                "lanfold-web: could not record {action:?} in the audit log: {}",
                e.code
            );
        }
    });
}

/// Remembers when the user last signed in. Failing to is not worth failing a sign-in for.
fn record_login(state: &AppState, name: &str) {
    let (inner, name) = (Arc::clone(&state.0), name.to_owned());
    tokio::task::spawn_blocking(move || {
        let _guard = inner
            .users_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Ok(mut file) = UsersFile::load(&inner.users_file) {
            file.touch_login(&name, now_ms());
            let _ = file.save(&inner.users_file);
        }
    });
}

// ───────────────────────── frontend ─────────────────────────

async fn static_files(State(state): State<AppState>, uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let asset = if path.is_empty() {
        None
    } else {
        state.0.assets.get(path)
    };
    let (asset, immutable) = match asset {
        Some(a) => (a, path.starts_with("assets/")),
        // A path with an extension is a missing file; anything else is a
        // client-side route and gets the app shell.
        None if path.rsplit('/').next().is_some_and(|f| f.contains('.')) => {
            return StatusCode::NOT_FOUND.into_response();
        }
        None => match state.0.assets.get("index.html") {
            Some(a) => (a, false),
            None => {
                return (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "The frontend is not built into this binary: run `pnpm build` in web/ and rebuild, or start with --web-root.",
                )
                    .into_response();
            }
        },
    };
    let cache = if immutable {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    Response::builder()
        .header(CONTENT_TYPE, asset.mime)
        .header(CACHE_CONTROL, cache)
        .body(Body::from(asset.body.into_owned()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}
