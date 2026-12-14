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
