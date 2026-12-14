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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LoginVia {
    Password,
    Tailscale,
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
pub struct TailscaleLogin {
    pub login: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginOptions {
    pub host: String,
    pub address: String,
    pub tailscale: Option<TailscaleLogin>,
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
