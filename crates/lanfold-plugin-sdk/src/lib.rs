//! SDK for writing Lanfold plugins.
//!
//! A plugin is a separate executable, `lanfold-plugin-<id>`, started by the agent with
//! `--socket PATH --data-dir DIR`. It listens on that unix socket and answers JSON-RPC 2.0
//! requests, one JSON object per line ([`rpc`]). [`manifest`] is the `manifest.toml` every
//! plugin ships. [`serve`] runs the socket for a handler; the host side lives in
//! `lanfold-plugin-host`.
//!
//! Protocol version `plugin_api = "1"`. Methods every plugin answers:
//! `plugin.info` (id and version, answered by the SDK); the rest are the plugin's own. A plugin that
//! has a page also answers `plugin.ui` (a [`ui::Ui`]) and `plugin.i18n` (its texts, see [`ui`]).

pub mod manifest;
pub mod rpc;
#[cfg(unix)]
mod server;
pub mod ui;

pub use manifest::{Manifest, PLUGIN_API};
pub use rpc::{Request, Response, RpcError};
#[cfg(unix)]
pub use server::{BoxFuture, Handler, Plugin, call, not_found, serve};
