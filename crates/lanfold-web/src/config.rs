//! Settings of `lanfold-web`: defaults, then `[web]` of `/etc/lanfold/lanfold.toml`,
//! then command-line flags.

use std::net::SocketAddr;
use std::path::PathBuf;

use serde::Deserialize;

pub const DEFAULT_CONFIG: &str = "/etc/lanfold/lanfold.toml";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebConfig {
    /// Loopback by default: exposing the panel on a LAN or Tailscale address is an
    /// explicit choice until the interface-aware default (brief §8) exists.
    pub listen: SocketAddr,
    pub agent_socket: PathBuf,
    pub users_file: PathBuf,
    /// Serve the frontend from this directory instead of the embedded copy.
    pub web_root: Option<PathBuf>,
    /// Add `Secure` to the session cookie (set it when TLS is terminated in front).
    pub secure_cookie: bool,
}

impl Default for WebConfig {
    fn default() -> Self {
        Self {
            listen: SocketAddr::from(([127, 0, 0, 1], 8080)),
            agent_socket: PathBuf::from("/run/lanfold/agent.sock"),
            users_file: PathBuf::from("/var/lib/lanfold/users.toml"),
            web_root: None,
            secure_cookie: false,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
struct File {
    #[serde(default)]
    web: Web,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Web {
    listen: Option<SocketAddr>,
    agent_socket: Option<PathBuf>,
    users_file: Option<PathBuf>,
    web_root: Option<PathBuf>,
    secure_cookie: Option<bool>,
}

impl WebConfig {
    /// Applies the `[web]` table of a `lanfold.toml` over `self`.
    pub fn with_toml(mut self, text: &str) -> Result<Self, String> {
        let w = toml::from_str::<File>(text).map_err(|e| e.to_string())?.web;
        if let Some(v) = w.listen {
            self.listen = v;
        }
        if let Some(v) = w.agent_socket {
            self.agent_socket = v;
        }
        if let Some(v) = w.users_file {
            self.users_file = v;
        }
        if let Some(v) = w.web_root {
            self.web_root = Some(v);
        }
        if let Some(v) = w.secure_cookie {
            self.secure_cookie = v;
        }
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_listen_on_loopback_only() {
        assert!(WebConfig::default().listen.ip().is_loopback());
    }

    #[test]
    fn toml_overrides_only_what_it_names() {
        let c = WebConfig::default()
            .with_toml("[web]\nlisten = \"0.0.0.0:9000\"\nsecure_cookie = true\n[other]\nx = 1\n")
            .expect("valid");
        assert_eq!(c.listen, SocketAddr::from(([0, 0, 0, 0], 9000)));
        assert!(c.secure_cookie);
        assert_eq!(c.agent_socket, WebConfig::default().agent_socket);
    }

    #[test]
    fn bad_toml_and_unknown_web_keys_are_errors() {
        assert!(
            WebConfig::default()
                .with_toml("[web]\nlisten = 5\n")
                .is_err()
        );
        assert!(
            WebConfig::default()
                .with_toml("[web]\nlsten = \"x\"\n")
                .is_err()
        );
        assert!(WebConfig::default().with_toml("").is_ok());
    }
}
