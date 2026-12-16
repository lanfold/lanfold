//! Joining a Wi-Fi network as a client. Not a desired state (there is nothing to roll back to
//! once the link is gone), so it is a direct call, not part of the apply engine; the backend
//! restores the previous connection itself when a join fails.

use lanfold_proto::wifi::{JoinRequest, Scan};

use crate::apply::BoxFuture;

pub trait WifiClient: Send + Sync + std::fmt::Debug {
    /// Looks for networks (asks the radio to scan first) and marks the one in use.
    fn scan<'a>(&'a self, interface: &'a str) -> BoxFuture<'a, Result<Scan, String>>;
    /// Joins a network. On failure the interface is put back on what it was joined to.
    fn join<'a>(&'a self, req: &'a JoinRequest) -> BoxFuture<'a, Result<(), String>>;
}
