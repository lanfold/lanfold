//! Running a plugin as a hardened systemd unit instead of as the agent's child.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use lanfold_core::cmd::{Runner, SystemRunner};
use lanfold_plugin_sdk::Manifest;

#[derive(Clone)]
pub struct Sandbox {
    pub runner: Arc<dyn Runner>,
    /// Where systemd looks for drop-ins that last until reboot (`/run/systemd/system`).
    pub dropin_root: PathBuf,
    /// Where the units' runtime directories are (`/run`); the socket is
    /// `<socket_root>/lanfold-plugin-<id>/plugin.sock`, the directory the unit creates.
    pub socket_root: PathBuf,
}

impl std::fmt::Debug for Sandbox {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Sandbox")
            .field("dropin_root", &self.dropin_root)
            .finish_non_exhaustive()
    }
}

impl Default for Sandbox {
    fn default() -> Self {
        Self {
            runner: Arc::new(SystemRunner),
            dropin_root: "/run/systemd/system".into(),
            socket_root: "/run".into(),
        }
    }
}

impl Sandbox {
    pub fn unit(id: &str) -> String {
        format!("lanfold-plugin@{id}.service")
    }

    pub fn socket(&self, id: &str) -> PathBuf {
        self.socket_root
            .join(format!("lanfold-plugin-{id}"))
            .join("plugin.sock")
    }

    /// What this plugin's manifest changes about the template unit. Today: a plugin that asks
    /// for no network host gets a private, empty network namespace.
    pub fn dropin(m: &Manifest, bin: &Path) -> String {
        let mut s = String::from(
            "# Written by lanfold-agent from the plugin's manifest; do not edit.\n[Service]\n",
        );
        // The template sets the runtime directory `/run/lanfold-plugin-<id>` and the state
        // directory `/var/lib/lanfold-plugin/<id>`; the plugin gets them as arguments.
        s.push_str(&format!(
            "ExecStart=\nExecStart={} --socket /run/lanfold-plugin-{id}/plugin.sock --data-dir /var/lib/lanfold-plugin/{id}\n",
            bin.display(),
            id = m.id
        ));
        if m.permissions.net_egress.is_empty() {
            s.push_str("PrivateNetwork=yes\n");
        }
        s
    }

    /// Writes the drop-in; true when it changed (systemd must reload).
    pub fn write_dropin(&self, m: &Manifest, bin: &Path) -> Result<bool, String> {
        let dir = self.dropin_root.join(format!("{}.d", Self::unit(&m.id)));
        let file = dir.join("10-lanfold.conf");
        let text = Self::dropin(m, bin);
        if std::fs::read_to_string(&file).is_ok_and(|old| old == text) {
            return Ok(false);
        }
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        std::fs::write(&file, text).map_err(|e| format!("{}: {e}", file.display()))?;
        Ok(true)
    }

    pub async fn systemctl(&self, args: &[&str]) -> Result<(), String> {
        let mut full = vec!["--no-ask-password"];
        full.extend_from_slice(args);
        let out = self.runner.run("systemctl", &full).await?;
        if out.success {
            Ok(())
        } else {
            Err(format!("systemctl {}: {}", args.join(" "), out.stderr))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(net: &str) -> Manifest {
        Manifest::parse(&format!("id = \"x\"\nname = \"X\"\nversion = \"1.0.0\"\nplugin_api = \"1\"\npublisher = \"p\"\nlicense = \"MIT\"\n[permissions]\nnet_egress = {net}\n"))
            .unwrap_or_else(|e| panic!("{e}"))
    }

    #[test]
    fn a_plugin_that_asks_for_no_network_gets_none() {
        let bin = Path::new("/opt/p/bin/lanfold-plugin-x");
        let none = Sandbox::dropin(&manifest("[]"), bin);
        assert!(none.contains("PrivateNetwork=yes"));
        assert!(
            none.contains(
                "ExecStart=/opt/p/bin/lanfold-plugin-x --socket /run/lanfold-plugin-x/plugin.sock"
            ),
            "{none}"
        );
        assert!(!Sandbox::dropin(&manifest("[\"example.com\"]"), bin).contains("PrivateNetwork"));
        assert_eq!(
            Sandbox::unit("captive-portal"),
            "lanfold-plugin@captive-portal.service"
        );
    }
}
