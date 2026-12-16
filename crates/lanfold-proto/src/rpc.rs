//! The agent socket protocol: one JSON object per line, request then response.
//!
//! ```text
//! -> {"id":1,"method":"host","params":{}}
//! <- {"id":1,"result":{...}}          or          {"id":1,"error":{...}}
//! ```
//!
//! The agent only answers a fixed set of typed methods ([`method`]); there is
//! no generic "run a command" call.

use serde::{Deserialize, Serialize};

use crate::api::ApiError;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Request {
    pub id: u64,
    pub method: String,
    #[serde(default)]
    pub params: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Response {
    pub id: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<ApiError>,
}

impl Response {
    pub fn ok(id: u64, result: serde_json::Value) -> Self {
        Self {
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: u64, error: ApiError) -> Self {
        Self {
            id,
            result: None,
            error: Some(error),
        }
    }
}

/// Method names. All of them are read-only in M2.
pub mod method {
    pub const HOST: &str = "host";
    pub const OVERVIEW: &str = "overview";
    pub const PLATFORM: &str = "platform";
    pub const BACKENDS: &str = "backends";
    pub const INTERFACES: &str = "interfaces";
    pub const LOGS: &str = "logs";
    pub const PROCESSES: &str = "processes";
    /// Params: [`super::MetricsQuery`].
    pub const METRICS: &str = "metrics";
    /// Params: [`super::FirewallOp`]. The only methods that change the system
    /// are the ones behind this name, and they go through the apply engine.
    pub const FIREWALL: &str = "firewall";
    /// Params: [`super::FirewallOp`] again, for the network category. Plan, apply,
    /// confirm and rollback act on every pending category at once, as they do
    /// behind [`FIREWALL`].
    pub const NETWORK: &str = "network";
    /// Params: [`super::FirewallOp`] for the DHCP and DNS category (dnsmasq).
    pub const DHCP: &str = "dhcp";
    /// No params. The active DHCP leases ([`crate::dhcp::Lease`]), read-only.
    pub const DHCP_LEASES: &str = "dhcp_leases";
    /// Params: [`super::FirewallOp`] for the Wi-Fi access point category (hostapd).
    pub const PLUGINS: &str = "plugins";
    pub const PLUGIN_CALL: &str = "plugin_call";
    pub const WAN: &str = "wan";
    pub const WAN_STATUS: &str = "wan_status";
    pub const WIFI: &str = "wifi";
    /// No params. The Wi-Fi interfaces and what they can do ([`crate::wifi::Radio`]).
    pub const WIFI_RADIOS: &str = "wifi_radios";
    pub const WIFI_SCAN: &str = "wifi_scan";
    pub const WIFI_JOIN: &str = "wifi_join";
    /// Params: [`crate::api::AuditNote`]. Appends one entry to the audit log.
    pub const AUDIT: &str = "audit";
}

/// Parameters of [`method::LOGS`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogQuery {
    /// `system`, `kernel` or `audit`.
    pub source: String,
    /// Unit name, or empty / `all` for every unit.
    pub unit: String,
    /// Minimum level: `debug`, `info`, `warn`, `err` (empty = all).
    pub level: String,
    /// `15m` or `1h`.
    pub range: String,
    /// Case-insensitive substring filter on the message.
    pub q: String,
}

/// Parameters of [`method::METRICS`]: points with `t` greater than `since_ms`
/// (0 = everything the agent still holds), at most `limit` of the newest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct MetricsQuery {
    pub since_ms: u64,
    pub limit: usize,
}

/// Parameters of [`method::FIREWALL`]. `actor` is the signed-in user the web
/// server acts for; it ends up in the audit log.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum FirewallOp {
    /// The applied configuration, the pending one and any apply waiting for confirmation.
    Get,
    /// Saves a pending configuration without touching the system.
    Save {
        actor: String,
        config: serde_json::Value,
    },
    /// What applying the pending configuration would change.
    Plan,
    /// Puts the pending configuration on the system and opens the confirmation window.
    Apply {
        actor: String,
    },
    Confirm {
        actor: String,
        id: String,
    },
    Rollback {
        actor: String,
        id: String,
    },
    /// Throws the pending configuration away.
    Discard {
        actor: String,
    },
}
