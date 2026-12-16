//! Types shared by the Lanfold agent, web server and CLI.
//!
//! [`api`] is the JSON the web server serves under `/api/v1` (it mirrors
//! `web/src/api/types.ts`); [`rpc`] is the line-delimited JSON protocol on the
//! agent socket.

pub mod api;
pub mod dhcp;
pub mod firewall;
pub mod network;
pub mod rpc;
pub mod time;
pub mod wan;
pub mod wifi;
