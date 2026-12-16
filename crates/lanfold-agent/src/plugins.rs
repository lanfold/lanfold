//! Installed plugins, started with the agent. Each runs as its own process (see
//! `lanfold-plugin-host`); the agent only lists them and passes calls through.

use std::collections::BTreeMap;

use lanfold_plugin_host::{Host, Running};
use lanfold_proto::api::ApiError;
use serde_json::{Value, json};
use tokio::sync::Mutex;

#[derive(Debug)]
pub struct Plugins {
    host: Host,
    running: Mutex<BTreeMap<String, Running>>,
    /// Plugins that are installed but did not start, and why.
    problems: std::sync::Mutex<Vec<String>>,
    installed: Vec<lanfold_plugin_host::Installed>,
}

impl Plugins {
    /// Starts every valid plugin in the host's directory. One that fails is reported, not fatal.
    pub async fn start(host: Host) -> Self {
        let (installed, mut problems) = host.installed();
        let mut running = BTreeMap::new();
        for p in &installed {
            match host.start(p).await {
                Ok(r) => {
                    running.insert(p.manifest.id.clone(), r);
                }
                Err(e) => problems.push(format!("{}: {e}", p.manifest.id)),
            }
        }
        Self {
            host,
            running: Mutex::new(running),
            problems: std::sync::Mutex::new(problems),
            installed,
        }
    }

    pub fn problems(&self) -> Vec<String> {
        self.problems
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub async fn list(&self) -> Value {
        let mut run = self.running.lock().await;
        let mut rows: Vec<Value> = Vec::new();
        for p in &self.installed {
            let m = &p.manifest;
            let alive = match run.get_mut(&m.id) {
                Some(r) => r.is_alive().await,
                None => false,
            };
            rows.push(
                json!({"id": m.id, "name": m.name, "version": m.version, "publisher": m.publisher,
                       "state": if alive { "running" } else { "stopped" },
                       "permissions": m.permissions, "menu": m.ui.as_ref().map(|u| &u.menu)}),
            );
        }
        json!({"plugins": rows, "problems": self.problems(), "dir": self.host.plugins_dir})
    }

    pub async fn call(&self, id: &str, method: &str, params: Value) -> Result<Value, ApiError> {
        let run = self.running.lock().await;
        let Some(r) = run.get(id) else {
            return Err(ApiError::new("not_found", "error.not_found")
                .with_detail(format!("no running plugin {id:?}")));
        };
        r.call(method, params).await.map_err(|e| {
            ApiError::new("plugin_error", "error.plugin_error").with_detail(e.to_string())
        })
    }
}
