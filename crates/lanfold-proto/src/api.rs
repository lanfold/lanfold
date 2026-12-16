//! JSON bodies of the `/api/v1` endpoints. Field names and shapes mirror
//! `web/src/api/types.ts`; change both together.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Health of a thing, always shown as dot + word (design rule).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Health {
    Ok,
    Warn,
    Bad,
    Off,
    Info,
}

/// Uniform error body (brief §10). The frontend translates `message_key`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ApiError {
    pub code: String,
    pub message_key: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl ApiError {
    pub fn new(code: &str, message_key: &str) -> Self {
        Self {
            code: code.to_owned(),
            message_key: message_key.to_owned(),
            params: BTreeMap::new(),
            detail: None,
        }
    }

    #[must_use]
    pub fn with_param(mut self, key: &str, value: impl Into<serde_json::Value>) -> Self {
        self.params.insert(key.to_owned(), value.into());
        self
    }

    #[must_use]
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    Operator,
    Viewer,
}

/// What a signed-in user may do. The server enforces these; the Users page shows
/// the same table, so what you read there is what is checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Permission {
    /// See every page.
    View,
    /// Save, apply, confirm and roll back firewall changes.
    FirewallWrite,
    /// Add, change and remove users.
    UsersManage,
    /// Save, apply, confirm and roll back network (interface) changes.
    NetworkWrite,
}

impl Permission {
    pub const ALL: [Self; 4] = [
        Self::View,
        Self::FirewallWrite,
        Self::UsersManage,
        Self::NetworkWrite,
    ];
}

impl Role {
    pub const ALL: [Self; 3] = [Self::Admin, Self::Operator, Self::Viewer];

    /// Operators can see everything and nothing more yet: they gain the network
    /// pages' write permissions as those become writable (firewall and users stay
    /// with admins).
    pub fn permissions(self) -> &'static [Permission] {
        match self {
            Self::Admin => &Permission::ALL,
            Self::Operator | Self::Viewer => &[Permission::View],
        }
    }

    pub fn allows(self, p: Permission) -> bool {
        self.permissions().contains(&p)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LoginVia {
    /// Identity providers (a Tailscale plugin, say) will add variants.
    Password,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionUser {
    pub name: String,
    pub role: Role,
    pub via: LoginVia,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    pub user: SessionUser,
    pub csrf_token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginOptions {
    pub host: String,
    pub address: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WanSummary {
    pub name: String,
    pub health: Health,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HostSummary {
    pub hostname: String,
    pub address: String,
    pub uptime_s: u64,
    /// RFC 3339, UTC.
    pub boot_time: String,
    pub load: [f64; 3],
    pub cpu_percent: f64,
    pub cpu_temp_c: Option<f64>,
    pub mem_total_b: u64,
    pub mem_used_b: u64,
    pub wan: WanSummary,
    /// Pending changes not applied yet (always 0 until the write path exists).
    pub unapplied: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MemoryEntry {
    pub label_key: String,
    pub used_b: u64,
    pub total_b: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StorageEntry {
    pub mount: String,
    pub device: String,
    pub used_b: u64,
    pub total_b: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ServiceEntry {
    pub name: String,
    pub health: Health,
    pub state: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Lease {
    pub hostname: Option<String>,
    pub ip: String,
    pub mac: String,
    pub expires_s: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Overview {
    pub lan_clients: u32,
    pub lan_fixed: u32,
    pub wan_rx_bps: f64,
    pub wan_tx_bps: f64,
    pub wan_device: String,
    pub memory: Vec<MemoryEntry>,
    pub storage: Vec<StorageEntry>,
    pub services: Vec<ServiceEntry>,
    pub leases: Vec<Lease>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CandidateState {
    Active,
    Available,
    Missing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BackendMode {
    Auto,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActiveBackend {
    pub name: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Candidate {
    pub name: String,
    pub state: CandidateState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendCategory {
    pub id: String,
    pub active: Option<ActiveBackend>,
    pub candidates: Vec<Candidate>,
    pub health: Health,
    pub mode: BackendMode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Zone {
    Lan,
    Wan,
    Vpn,
    Docker,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InterfaceView {
    pub name: String,
    pub zone: Option<Zone>,
    pub device: String,
    pub protocol: String,
    pub managed_by: Option<String>,
    pub health: Health,
    pub uptime_s: Option<u64>,
    pub mac: Option<String>,
    pub rx_b: u64,
    pub tx_b: u64,
    pub ipv4: Vec<String>,
    pub ipv6: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Err,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogLine {
    /// RFC 3339, UTC.
    pub ts: String,
    pub level: LogLevel,
    pub unit: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogResult {
    pub lines: Vec<LogLine>,
    pub shown: u32,
    pub total: u32,
    pub units: Vec<String>,
    pub volatile: bool,
    pub max_b: u64,
    pub journal_b: u64,
    pub errors_since_boot: u32,
    pub error_units: Vec<String>,
    pub warnings_since_boot: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProcessInfo {
    pub pid: u32,
    pub owner: String,
    pub command: String,
    /// Percent of one CPU since the previous sample.
    pub cpu: f64,
    /// Percent of physical memory (resident set).
    pub mem: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopProcess {
    pub name: String,
    pub cpu: f64,
    pub mem: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProcessSummary {
    pub cpu_percent: f64,
    pub user: f64,
    pub sys: f64,
    pub iowait: f64,
    pub count: u32,
    pub running: u32,
    pub sleeping: u32,
    pub threads: u32,
    pub containers: u32,
    pub container_mem_b: u64,
    pub top: Option<TopProcess>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProcessList {
    pub summary: ProcessSummary,
    pub processes: Vec<ProcessInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Traffic {
    /// Bits per second.
    pub rx: f64,
    pub tx: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Connections {
    pub tcp: u32,
    pub udp: u32,
    pub other: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Wifi {
    pub signal: f64,
    pub noise: f64,
    pub bitrate: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MetricPoint {
    /// Unix time in milliseconds.
    pub t: u64,
    pub traffic: BTreeMap<String, Traffic>,
    pub load: [f64; 3],
    pub conn: Connections,
    pub wifi: Wifi,
}

/// An apply that is waiting for the user to confirm it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApplyStatus {
    pub id: String,
    pub remaining_s: u64,
    pub categories: Vec<String>,
}

/// What `GET /api/v1/firewall/config` returns. The configurations are
/// [`crate::firewall::FirewallConfig`] values.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FirewallView {
    /// What is applied and confirmed (`None` until the first confirmed apply).
    pub current: Option<serde_json::Value>,
    /// Saved but not applied.
    pub pending: Option<serde_json::Value>,
    pub waiting: Option<ApplyStatus>,
    /// The system component that applies this category (`NetworkManager`...).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backend: Option<String>,
    /// Optional parts of the configuration that backend supports (`dhcp_server`...).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub features: Vec<String>,
}

/// Returned by `POST /api/v1/firewall/apply`: confirm this id before the time runs out.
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

// ───────────────────────── users and roles ─────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserSummary {
    pub name: String,
    pub role: Role,
    /// RFC 3339, UTC; `None` if the user never signed in.
    pub last_login: Option<String>,
    /// The caller's own account.
    pub is_self: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RolePermissions {
    pub role: Role,
    pub permissions: Vec<Permission>,
}

/// `GET /api/v1/users`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsersView {
    pub users: Vec<UserSummary>,
    pub roles: Vec<RolePermissions>,
}

/// `POST /api/v1/users`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewUser {
    pub name: String,
    pub role: Role,
    pub password: String,
}

/// `PUT /api/v1/users/{name}`: whatever is present is changed.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct UserChange {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
}

/// `PUT /api/v1/session/password`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PasswordChange {
    pub current: String,
    pub new: String,
}

/// A note for the audit log, sent by the web server for what happens in it
/// (sign-ins, user changes). The agent owns the log file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditNote {
    pub actor: String,
    pub action: String,
    pub ok: bool,
    pub detail: String,
}

#[cfg(test)]
mod role_tests {
    use super::*;

    #[test]
    fn only_admins_manage_users_and_the_firewall() {
        for p in Permission::ALL {
            assert!(Role::Admin.allows(p), "{p:?}");
        }
        for r in [Role::Operator, Role::Viewer] {
            assert!(r.allows(Permission::View));
            assert!(!r.allows(Permission::FirewallWrite));
            assert!(!r.allows(Permission::UsersManage));
        }
    }

    #[test]
    fn every_role_can_view_and_the_table_is_complete() {
        assert!(Role::ALL.iter().all(|r| r.allows(Permission::View)));
        assert_eq!(Role::ALL.len(), 3);
        assert_eq!(
            serde_json::to_string(&Permission::FirewallWrite).expect("json"),
            "\"firewall_write\""
        );
    }
}
