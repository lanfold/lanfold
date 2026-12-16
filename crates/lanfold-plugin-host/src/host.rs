use std::path::{Path, PathBuf};
use std::time::Duration;

use lanfold_plugin_sdk::{Manifest, RpcError, call};

use crate::sandbox::Sandbox;
use serde_json::Value;
use tokio::process::{Child, Command};

#[derive(Debug, Clone)]
pub struct Host {
    /// Where plugins are installed, one directory per id.
    pub plugins_dir: PathBuf,
    /// Where each plugin's socket goes (`<run_dir>/<id>.sock`).
    pub run_dir: PathBuf,
    /// Plugin data directories (`<data_dir>/<id>`), created for plugins with `storage = "own"`.
    pub data_dir: PathBuf,
    /// Run plugins as hardened systemd units; `None` runs them as the agent's children.
    pub sandbox: Option<Sandbox>,
}

#[derive(Debug, Clone)]
pub struct Installed {
    pub manifest: Manifest,
    pub dir: PathBuf,
}

#[derive(Debug)]
pub struct Running {
    pub manifest: Manifest,
    socket: PathBuf,
    how: How,
}

#[derive(Debug)]
enum How {
    Child(Child),
    Unit(Sandbox),
}

impl Host {
    /// Every valid plugin in `plugins_dir`. A directory whose manifest is bad is skipped and
    /// named in the second list, so one broken plugin never hides the others.
    pub fn installed(&self) -> (Vec<Installed>, Vec<String>) {
        let (mut ok, mut bad) = (Vec::new(), Vec::new());
        let Ok(entries) = std::fs::read_dir(&self.plugins_dir) else {
            return (ok, bad);
        };
        for e in entries.flatten().filter(|e| e.path().is_dir()) {
            let name = e.file_name().to_string_lossy().into_owned();
            match self.load(&e.path()) {
                Ok(i) if i.manifest.id == name => ok.push(i),
                Ok(i) => bad.push(format!("{name}: the manifest says id {:?}", i.manifest.id)),
                Err(m) => bad.push(format!("{name}: {m}")),
            }
        }
        ok.sort_by(|a, b| a.manifest.id.cmp(&b.manifest.id));
        (ok, bad)
    }

    pub fn load(&self, dir: &Path) -> Result<Installed, String> {
        let text = std::fs::read_to_string(dir.join("manifest.toml"))
            .map_err(|e| format!("manifest.toml: {e}"))?;
        let manifest = Manifest::parse(&text)?;
        Ok(Installed {
            manifest,
            dir: dir.to_owned(),
        })
    }

    /// Starts the plugin and waits until its socket answers.
    pub async fn start(&self, p: &Installed) -> Result<Running, String> {
        match &self.sandbox {
            Some(sb) => self.start_unit(p, sb).await,
            None => self.start_child(p).await,
        }
    }

    async fn start_unit(&self, p: &Installed, sb: &Sandbox) -> Result<Running, String> {
        let id = &p.manifest.id;
        let unit = Sandbox::unit(id);
        let bin = p.dir.join("bin").join(p.manifest.binary_name());
        if sb.write_dropin(&p.manifest, &bin)? {
            sb.systemctl(&["daemon-reload"]).await?;
        }
        // `restart`, so a plugin that was running before the agent started is the current build.
        sb.systemctl(&["restart", &unit]).await?;
        let socket = sb.socket(id);
        for _ in 0..100 {
            if call(&socket, "plugin.info", Value::Null)
                .await
                .is_ok_and(|v| v["id"] == id.as_str())
            {
                return Ok(Running {
                    manifest: p.manifest.clone(),
                    socket,
                    how: How::Unit(sb.clone()),
                });
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let _ = sb.systemctl(&["stop", &unit]).await;
        Err(format!(
            "{id} did not answer on its socket (see journalctl -u {unit})"
        ))
    }

    async fn start_child(&self, p: &Installed) -> Result<Running, String> {
        let id = &p.manifest.id;
        let bin = p.dir.join("bin").join(p.manifest.binary_name());
        std::fs::create_dir_all(&self.run_dir)
            .map_err(|e| format!("{}: {e}", self.run_dir.display()))?;
        let data = self.data_dir.join(id);
        if p.manifest.permissions.storage == "own" {
            std::fs::create_dir_all(&data).map_err(|e| format!("{}: {e}", data.display()))?;
        }
        let socket = self.run_dir.join(format!("{id}.sock"));
        let _ = std::fs::remove_file(&socket);
        // Args array only; nothing here is ever given to a shell.
        let mut child = Command::new(&bin)
            .arg("--socket")
            .arg(&socket)
            .arg("--data-dir")
            .arg(&data)
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("cannot start {}: {e}", bin.display()))?;
        for _ in 0..100 {
            if let Ok(Some(status)) = child.try_wait() {
                return Err(format!("{id} exited at start ({status})"));
            }
            if call(&socket, "plugin.info", Value::Null)
                .await
                .is_ok_and(|v| v["id"] == id.as_str())
            {
                return Ok(Running {
                    manifest: p.manifest.clone(),
                    socket,
                    how: How::Child(child),
                });
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let _ = child.kill().await;
        Err(format!("{id} did not answer on its socket"))
    }
}

impl Running {
    pub async fn call(&self, method: &str, params: Value) -> Result<Value, RpcError> {
        call(&self.socket, method, params).await
    }

    pub async fn is_alive(&mut self) -> bool {
        match &mut self.how {
            How::Child(c) => matches!(c.try_wait(), Ok(None)),
            How::Unit(_) => call(&self.socket, "plugin.info", Value::Null).await.is_ok(),
        }
    }

    pub async fn stop(mut self) {
        match &mut self.how {
            How::Child(c) => {
                let _ = c.kill().await;
                let _ = std::fs::remove_file(&self.socket);
            }
            How::Unit(sb) => {
                let _ = sb
                    .systemctl(&["stop", &Sandbox::unit(&self.manifest.id)])
                    .await;
            }
        }
    }
}
