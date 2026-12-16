//! The Multi-WAN applier: validates, writes the routes, and checks there is still a way out.

use std::sync::Arc;

use lanfold_core::apply::{Applier, BoxFuture};
use lanfold_core::cmd::{Runner, SystemRunner};
use lanfold_core::health::{PROC_ROUTE, has_default_route};
use lanfold_proto::wan::{WanConfig, describe};
use serde_json::Value;

use crate::monitor::{Shared, reconcile};

pub struct WanApplier {
    shared: Shared,
    runner: Arc<dyn Runner>,
    /// Where the kernel lists routes; a test points it at a file.
    proc_route: std::path::PathBuf,
}

impl std::fmt::Debug for WanApplier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WanApplier").finish_non_exhaustive()
    }
}

impl WanApplier {
    pub fn new(shared: Shared) -> Self {
        Self::with(shared, Arc::new(SystemRunner), PROC_ROUTE.into())
    }

    pub fn with(shared: Shared, runner: Arc<dyn Runner>, proc_route: std::path::PathBuf) -> Self {
        Self {
            shared,
            runner,
            proc_route,
        }
    }

    fn parse(desired: &Value) -> Result<WanConfig, String> {
        let c: WanConfig = serde_json::from_value(desired.clone())
            .map_err(|e| format!("not a Multi-WAN configuration: {e}"))?;
        c.validate()?;
        Ok(c)
    }

    async fn install(&self, c: Option<WanConfig>) -> Result<(), String> {
        self.shared.set(c.clone());
        let up = self.shared.up();
        reconcile(&*self.runner, c.as_ref(), &up).await
    }
}

impl Applier for WanApplier {
    fn category(&self) -> &'static str {
        "wan"
    }

    fn backend(&self) -> &'static str {
        "ip route"
    }

    fn validate(&self, desired: &Value) -> Result<(), String> {
        Self::parse(desired).map(|_| ())
    }

    fn describe<'a>(
        &'a self,
        current: Option<&'a Value>,
        desired: &'a Value,
    ) -> BoxFuture<'a, Result<Vec<String>, String>> {
        Box::pin(async move {
            let want = Self::parse(desired)?;
            let have = current.and_then(|v| Self::parse(v).ok());
            Ok(describe(have.as_ref(), &want))
        })
    }

    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>> {
        Box::pin(async move {
            serde_json::to_string(&self.shared.lock().config).map_err(|e| e.to_string())
        })
    }

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move { self.install(Some(Self::parse(desired)?)).await })
    }

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let c: Option<WanConfig> = serde_json::from_str(snapshot).map_err(|e| e.to_string())?;
            self.install(c).await
        })
    }

    fn health(&self) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(async move {
            let wanted = self
                .shared
                .lock()
                .config
                .as_ref()
                .is_some_and(|c| c.wans.iter().any(|w| w.enabled));
            let table = std::fs::read_to_string(&self.proc_route).unwrap_or_default();
            if wanted && !has_default_route(&table) {
                return Err("there is no default route after the change".to_owned());
            }
            Ok(())
        })
    }
}
