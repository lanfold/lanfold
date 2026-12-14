//! Lanfold privileged agent: answers a fixed set of typed, read-only requests
//! on a unix socket (see `lanfold_proto::rpc`).
//!
//! The parsers are platform independent; the socket server needs unix sockets.

pub mod agent;
mod firewall;
pub mod parse;
#[cfg(unix)]
pub mod server;
