//! Writes Lanfold's `.network` files and tells networkd about them.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use lanfold_core::apply::{Applier, BoxFuture};
use lanfold_proto::network::{InterfaceConfig, NetworkConfig};
use serde_json::Value;

use crate::render::{MARKER, file_name, interface_of, is_ours_by_name, render};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CmdOutput {
    pub success: bool,
    pub stderr: String,
}

/// Runs `networkctl`. A trait so tests can script the answers.
pub trait Runner: Send + Sync {
    fn run<'a>(&'a self, args: &'a [&'a str]) -> BoxFuture<'a, Result<CmdOutput, String>>;
}

/// The real thing: `networkctl` from `$PATH`, an argument array, a time limit.
#[derive(Debug, Clone, Default)]
pub struct SystemRunner;

impl Runner for SystemRunner {
    fn run<'a>(&'a self, args: &'a [&'a str]) -> BoxFuture<'a, Result<CmdOutput, String>> {
        Box::pin(async move {
            let child = tokio::process::Command::new("networkctl")
                .args(args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .spawn()
                .map_err(|e| format!("cannot run networkctl: {e}"))?;
            let out = tokio::time::timeout(Duration::from_secs(20), child.wait_with_output())
                .await
                .map_err(|_| "networkctl did not finish in 20 seconds".to_owned())?
                .map_err(|e| e.to_string())?;
            Ok(CmdOutput {
                success: out.status.success(),
                stderr: String::from_utf8_lossy(&out.stderr).trim().to_owned(),
            })
        })
    }
}

type Files = BTreeMap<String, String>;

pub struct NetworkdApplier {
    dir: PathBuf,
    runner: Arc<dyn Runner>,
    route_table: PathBuf,
    /// How long `health` waits for a default route to come back (DHCP takes a moment).
    settle: Duration,
    /// Whether the system had an IPv4 default route just before the last apply.
    had_default: Mutex<bool>,
}

impl std::fmt::Debug for NetworkdApplier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NetworkdApplier")
            .field("dir", &self.dir)
            .finish_non_exhaustive()
    }
}

impl NetworkdApplier {
    /// `dir` is networkd's configuration directory (`/etc/systemd/network`).
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self::with(
            dir,
            Arc::new(SystemRunner),
            "/proc/net/route".into(),
            Duration::from_secs(15),
        )
    }

    pub fn with(
        dir: impl Into<PathBuf>,
        runner: Arc<dyn Runner>,
        route_table: PathBuf,
        settle: Duration,
    ) -> Self {
        Self {
            dir: dir.into(),
            runner,
            route_table,
            settle,
            had_default: Mutex::new(false),
        }
    }

    fn parse(desired: &Value) -> Result<NetworkConfig, String> {
        let config: NetworkConfig = serde_json::from_value(desired.clone())
            .map_err(|e| format!("not a network configuration: {e}"))?;
        config.validate()?;
        Ok(config)
    }

    /// The files this backend wrote (name → content). A file without the marker is not ours.
    fn read_ours(&self) -> Result<Files, String> {
        let mut files = Files::new();
        let entries = match std::fs::read_dir(&self.dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(files),
            Err(e) => return Err(format!("cannot read {}: {e}", self.dir.display())),
        };
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if !is_ours_by_name(&name) {
                continue;
            }
            if let Ok(text) = std::fs::read_to_string(entry.path())
                && text.starts_with(MARKER)
            {
                files.insert(name, text);
            }
        }
        Ok(files)
    }

    /// Makes the directory hold exactly `want` of ours, leaving every other file alone.
    fn write_files(&self, want: &Files) -> Result<(), String> {
        let have = self.read_ours()?;
        std::fs::create_dir_all(&self.dir)
            .map_err(|e| format!("cannot create {}: {e}", self.dir.display()))?;
        for name in want.keys() {
            let path = self.dir.join(name);
            if path.exists() && !have.contains_key(name) {
                return Err(format!(
                    "{} exists and was not written by Lanfold; move it away or remove it first",
                    path.display()
                ));
            }
        }
        for (name, text) in want {
            if have.get(name) == Some(text) {
                continue;
            }
            let tmp = self.dir.join(format!(".{name}.tmp"));
            std::fs::write(&tmp, text)
                .map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
            std::fs::rename(&tmp, self.dir.join(name))
                .map_err(|e| format!("cannot replace {name}: {e}"))?;
        }
        for name in have.keys().filter(|n| !want.contains_key(*n)) {
            std::fs::remove_file(self.dir.join(name))
                .map_err(|e| format!("cannot remove {name}: {e}"))?;
        }
        Ok(())
    }

    async fn networkctl(&self, args: &[&str]) -> Result<(), String> {
        let out = self.runner.run(args).await?;
        if out.success {
            Ok(())
        } else {
            Err(format!(
                "networkctl {} failed: {}",
                args.join(" "),
                out.stderr
            ))
        }
    }

    /// Re-reads the files, then re-applies them to the links whose file changed.
    /// `strict`: a link that cannot be reconfigured (it does not exist) is an error.
    async fn reload(&self, before: &Files, after: &Files, strict: bool) -> Result<(), String> {
        let mut changed: Vec<&str> = after
            .iter()
            .filter(|(n, t)| before.get(*n) != Some(*t))
            .chain(before.iter().filter(|(n, _)| !after.contains_key(*n)))
            .filter_map(|(n, _)| interface_of(n))
            .collect();
        changed.sort_unstable();
        changed.dedup();
        self.networkctl(&["reload"]).await?;
        for name in changed {
            // One interface at a time: a missing one must not stop the others.
            let r = self.networkctl(&["reconfigure", name]).await;
            if strict {
                r?;
            }
        }
        Ok(())
    }

    fn default_route(&self) -> bool {
        std::fs::read_to_string(&self.route_table).is_ok_and(|t| has_default_route(&t))
    }
}

/// `/proc/net/route`: a default route has destination and mask 0 and the UP flag.
fn has_default_route(table: &str) -> bool {
    table.lines().skip(1).any(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        f.len() > 7
            && f[1] == "00000000"
            && f[7] == "00000000"
            && u32::from_str_radix(f[3], 16).is_ok_and(|flags| flags & 1 == 1)
    })
}

fn summary(i: &InterfaceConfig) -> String {
    let mut parts = Vec::new();
    if i.dhcp {
        parts.push("DHCP".to_owned());
    }
    if !i.addresses.is_empty() {
        parts.push(i.addresses.join(", "));
    }
    if let Some(gw) = i.gateway {
        parts.push(format!("gateway {gw}"));
    }
    if !i.dns.is_empty() {
        let dns: Vec<String> = i.dns.iter().map(ToString::to_string).collect();
        parts.push(format!("DNS {}", dns.join(", ")));
    }
    if let Some(mtu) = i.mtu {
        parts.push(format!("MTU {mtu}"));
    }
    parts.join("; ")
}

impl Applier for NetworkdApplier {
    fn category(&self) -> &'static str {
        "network"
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
            let have = match current {
                Some(c) => Self::parse(c)?,
                None => NetworkConfig::default(),
            };
            let mut lines = Vec::new();
            for i in &want.interfaces {
                match have.interfaces.iter().find(|h| h.name == i.name) {
                    None => lines.push(format!("{}: set to {}", i.name, summary(i))),
                    Some(h) if h != i => {
                        lines.push(format!("{}: change to {}", i.name, summary(i)))
                    }
                    Some(_) => {}
                }
            }
            for h in &have.interfaces {
                if !want.interfaces.iter().any(|i| i.name == h.name) {
                    lines.push(format!(
                        "{}: no longer managed by Lanfold (the system's own configuration applies)",
                        h.name
                    ));
                }
            }
            Ok(lines)
        })
    }

    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>> {
        Box::pin(
            async move { serde_json::to_string(&self.read_ours()?).map_err(|e| e.to_string()) },
        )
    }

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let config = Self::parse(desired)?;
            let want: Files = config
                .interfaces
                .iter()
                .map(|i| (file_name(&i.name), render(i)))
                .collect();
            let before = self.read_ours()?;
            *self
                .had_default
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = self.default_route();
            self.write_files(&want)?;
            self.reload(&before, &want, true).await
        })
    }

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let want: Files = serde_json::from_str(snapshot)
                .map_err(|e| format!("the saved network files do not load: {e}"))?;
            let before = self.read_ours()?;
            self.write_files(&want)?;
            self.reload(&before, &want, false).await
        })
    }

    fn health(&self) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(async move {
            let needed = *self
                .had_default
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if !needed {
                return Ok(());
            }
            let step = Duration::from_millis(500);
            let mut waited = Duration::ZERO;
            loop {
                if self.default_route() {
                    return Ok(());
                }
                if waited >= self.settle {
                    return Err("the system lost its default route".to_owned());
                }
                tokio::time::sleep(step).await;
                waited += step;
            }
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;

    struct Scripted {
        calls: Mutex<Vec<String>>,
        fail_on: Mutex<Option<String>>,
    }

    impl Runner for Scripted {
        fn run<'a>(&'a self, args: &'a [&'a str]) -> BoxFuture<'a, Result<CmdOutput, String>> {
            Box::pin(async move {
                let line = args.join(" ");
                self.calls.lock().unwrap().push(line.clone());
                let fail = self.fail_on.lock().unwrap().as_deref() == Some(line.as_str());
                Ok(CmdOutput {
                    success: !fail,
                    stderr: if fail { "boom".into() } else { String::new() },
                })
            })
        }
    }

    struct Rig {
        dir: PathBuf,
        routes: PathBuf,
        runner: Arc<Scripted>,
        applier: NetworkdApplier,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(self.dir.parent().unwrap());
        }
    }

    const WITH_DEFAULT: &str = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT\n\
        eth0\t00000000\t0102A8C0\t0003\t0\t0\t0\t00000000\t0\t0\t0\n";
    const NO_DEFAULT: &str = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT\n\
        eth0\t0001A8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0\n";

    fn rig(routes: &str) -> Rig {
        static N: AtomicU32 = AtomicU32::new(0);
        let root = std::env::temp_dir().join(format!(
            "lf-networkd-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let dir = root.join("network");
        std::fs::create_dir_all(&dir).unwrap();
        let route_file = root.join("route");
        std::fs::write(&route_file, routes).unwrap();
        let runner = Arc::new(Scripted {
            calls: Mutex::new(Vec::new()),
            fail_on: Mutex::new(None),
        });
        let applier =
            NetworkdApplier::with(&dir, runner.clone(), route_file.clone(), Duration::ZERO);
        Rig {
            dir,
            routes: route_file,
            runner,
            applier,
        }
    }

    fn cfg(v: Value) -> Value {
        serde_json::json!({ "interfaces": v })
    }

    fn lan(addr: &str) -> Value {
        serde_json::json!({ "name": "eth1", "addresses": [addr] })
    }

    fn calls(r: &Rig) -> Vec<String> {
        std::mem::take(&mut *r.runner.calls.lock().unwrap())
    }

    #[tokio::test]
    async fn apply_writes_the_files_reloads_and_reconfigures_what_changed() {
        let r = rig(WITH_DEFAULT);
        let a = cfg(serde_json::json!([lan("192.168.1.1/24"), {"name": "wan0", "dhcp": true}]));
        r.applier.apply(&a).await.unwrap();
        let text = std::fs::read_to_string(r.dir.join("05-lanfold-eth1.network")).unwrap();
        assert!(text.starts_with(MARKER) && text.contains("Address=192.168.1.1/24"));
        assert_eq!(
            calls(&r),
            ["reload", "reconfigure eth1", "reconfigure wan0"]
        );

        // Same again: nothing to reconfigure. Change one: only that one.
        r.applier.apply(&a).await.unwrap();
        assert_eq!(calls(&r), ["reload"]);
        let b = cfg(serde_json::json!([lan("192.168.1.2/24"), {"name": "wan0", "dhcp": true}]));
        r.applier.apply(&b).await.unwrap();
        assert_eq!(calls(&r), ["reload", "reconfigure eth1"]);
    }

    #[tokio::test]
    async fn removing_an_interface_deletes_only_lanfold_files() {
        let r = rig(WITH_DEFAULT);
        std::fs::write(
            r.dir.join("10-netplan-eth0.network"),
            "[Match]\nName=eth0\n",
        )
        .unwrap();
        std::fs::write(
            r.dir.join("05-lanfold-hand.network"),
            "[Match]\nName=hand\n",
        )
        .unwrap();
        r.applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.1/24")])))
            .await
            .unwrap();
        calls(&r);
        r.applier.apply(&cfg(serde_json::json!([]))).await.unwrap();
        assert!(!r.dir.join("05-lanfold-eth1.network").exists());
        assert!(r.dir.join("10-netplan-eth0.network").exists());
        assert!(
            r.dir.join("05-lanfold-hand.network").exists(),
            "no marker, not ours"
        );
        assert_eq!(calls(&r), ["reload", "reconfigure eth1"]);
    }

    #[tokio::test]
    async fn it_will_not_overwrite_a_file_it_did_not_write() {
        let r = rig(WITH_DEFAULT);
        std::fs::write(
            r.dir.join("05-lanfold-eth1.network"),
            "[Match]\nName=eth1\n",
        )
        .unwrap();
        let e = r
            .applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.1/24")])))
            .await
            .unwrap_err();
        assert!(e.contains("was not written by Lanfold"), "{e}");
        assert_eq!(
            std::fs::read_to_string(r.dir.join("05-lanfold-eth1.network")).unwrap(),
            "[Match]\nName=eth1\n"
        );
        assert!(
            calls(&r).is_empty(),
            "networkd is not told about a change that did not happen"
        );
    }

    #[tokio::test]
    async fn restore_puts_back_exactly_the_snapshot() {
        let r = rig(WITH_DEFAULT);
        r.applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.1/24")])))
            .await
            .unwrap();
        let snap = r.applier.snapshot().await.unwrap();
        let original = std::fs::read_to_string(r.dir.join("05-lanfold-eth1.network")).unwrap();

        r.applier
            .apply(&cfg(serde_json::json!([{"name": "eth2", "dhcp": true}])))
            .await
            .unwrap();
        calls(&r);
        r.applier.restore(&snap).await.unwrap();
        assert_eq!(
            std::fs::read_to_string(r.dir.join("05-lanfold-eth1.network")).unwrap(),
            original
        );
        assert!(!r.dir.join("05-lanfold-eth2.network").exists());
        assert_eq!(
            calls(&r),
            ["reload", "reconfigure eth1", "reconfigure eth2"]
        );
        assert!(r.applier.restore("not json").await.is_err());
    }

    #[tokio::test]
    async fn a_failing_networkctl_is_an_error_but_restore_tolerates_a_vanished_link() {
        let r = rig(WITH_DEFAULT);
        *r.runner.fail_on.lock().unwrap() = Some("reconfigure eth1".into());
        let e = r
            .applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.1/24")])))
            .await
            .unwrap_err();
        assert!(e.contains("reconfigure eth1 failed: boom"), "{e}");
        // The link is gone; putting the old (empty) state back must still succeed.
        r.applier.restore("{}").await.unwrap();
        *r.runner.fail_on.lock().unwrap() = Some("reload".into());
        assert!(r.applier.restore("{}").await.is_err());
    }

    #[tokio::test]
    async fn invalid_configurations_never_touch_the_disk() {
        let r = rig(WITH_DEFAULT);
        let bad = cfg(
            serde_json::json!([{"name": "eth1", "addresses": ["10.0.0.1/24"], "gateway": "10.9.9.9"}]),
        );
        assert!(r.applier.validate(&bad).is_err());
        assert!(r.applier.apply(&bad).await.is_err());
        assert_eq!(std::fs::read_dir(&r.dir).unwrap().count(), 0);
        assert!(r.applier.validate(&serde_json::json!("nope")).is_err());
    }

    #[tokio::test]
    async fn health_needs_the_default_route_only_if_there_was_one() {
        let r = rig(WITH_DEFAULT);
        let a = cfg(serde_json::json!([lan("10.0.0.1/24")]));
        r.applier.apply(&a).await.unwrap();
        r.applier.health().await.unwrap();
        std::fs::write(&r.routes, NO_DEFAULT).unwrap();
        assert!(
            r.applier
                .health()
                .await
                .unwrap_err()
                .contains("default route")
        );

        // A box that never had one (a LAN-only gateway) is not failed for lacking one.
        r.applier.apply(&a).await.unwrap();
        r.applier.health().await.unwrap();
    }

    #[tokio::test]
    async fn describe_says_what_changes() {
        let r = rig(WITH_DEFAULT);
        let old = cfg(serde_json::json!([lan("10.0.0.1/24"), {"name": "gone", "dhcp": true}]));
        let new = cfg(serde_json::json!([lan("10.0.0.2/24"), {"name": "wan0", "dhcp": true}]));
        let lines = r.applier.describe(Some(&old), &new).await.unwrap();
        assert_eq!(
            lines,
            [
                "eth1: change to 10.0.0.2/24",
                "wan0: set to DHCP",
                "gone: no longer managed by Lanfold (the system's own configuration applies)"
            ]
        );
        assert!(
            r.applier
                .describe(Some(&new), &new)
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn default_route_parsing_is_strict() {
        assert!(has_default_route(WITH_DEFAULT));
        assert!(!has_default_route(NO_DEFAULT));
        let down = WITH_DEFAULT.replace("0003", "0002");
        assert!(
            !has_default_route(&down),
            "a route that is not UP does not count"
        );
        assert!(!has_default_route(""));
    }
}
