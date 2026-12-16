//! Writes Lanfold's dnsmasq config and (re)starts its unit.

use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use lanfold_core::apply::{Applier, BoxFuture};
use lanfold_core::cmd::{Runner, SystemRunner};
use lanfold_core::health::ask_with;
use lanfold_proto::dhcp::{DhcpConfig, describe};
use serde_json::Value;

use crate::render::{MARKER, render};

/// Whether the resolver at an address answers. A trait so tests can script it.
pub trait Dns: Send + Sync {
    fn answers(&self, server: Ipv4Addr) -> BoxFuture<'_, bool>;
}

/// Asks `version.bind` (CHAOS TXT): dnsmasq answers it itself, so it says "up" even when
/// its upstream servers are down, which a recursive query would not.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemDns;

impl Dns for SystemDns {
    fn answers(&self, server: Ipv4Addr) -> BoxFuture<'_, bool> {
        const QUERY: [u8; 30] = [
            0x4c, 0x46, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0, // id "LF", question count 1
            7, b'v', b'e', b'r', b's', b'i', b'o', b'n', 4, b'b', b'i', b'n', b'd', 0, //
            0, 16, 0, 3, // TXT, CH
        ];
        Box::pin(async move { ask_with(SocketAddr::new(server.into(), 53), &QUERY).await })
    }
}

/// The systemd unit that runs Lanfold's dnsmasq (see `packaging/systemd/`).
pub const UNIT: &str = "lanfold-dnsmasq.service";

/// Where the files live; all of them configurable (CLAUDE.md §6).
#[derive(Debug, Clone)]
pub struct Paths {
    /// dnsmasq's config. The unit starts only if it exists.
    pub config: PathBuf,
    pub leases: PathBuf,
}

impl Default for Paths {
    fn default() -> Self {
        Self {
            config: "/etc/lanfold/dnsmasq/lanfold.conf".into(),
            leases: "/var/lib/lanfold/dnsmasq.leases".into(),
        }
    }
}

pub struct DnsmasqApplier {
    paths: Paths,
    runner: Arc<dyn Runner>,
    /// How long a restarted dnsmasq gets to fail before it counts as running.
    settle: Duration,
    /// How the served addresses are asked whether DNS answers.
    dns: Arc<dyn Dns>,
}

impl std::fmt::Debug for DnsmasqApplier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DnsmasqApplier")
            .field("paths", &self.paths)
            .finish_non_exhaustive()
    }
}

impl DnsmasqApplier {
    pub fn new(paths: Paths) -> Self {
        Self::with(paths, Arc::new(SystemRunner), Duration::from_secs(2))
    }

    pub fn with(paths: Paths, runner: Arc<dyn Runner>, settle: Duration) -> Self {
        Self::with_dns(paths, runner, settle, Arc::new(SystemDns))
    }

    pub fn with_dns(
        paths: Paths,
        runner: Arc<dyn Runner>,
        settle: Duration,
        dns: Arc<dyn Dns>,
    ) -> Self {
        Self {
            paths,
            runner,
            settle,
            dns,
        }
    }

    /// The IPv4 addresses `iface` has, as (address, prefix length).
    async fn addresses(&self, iface: &str) -> Result<Vec<(Ipv4Addr, u32)>, String> {
        let out = self
            .runner
            .run("ip", &["-j", "-4", "addr", "show", "dev", iface])
            .await?;
        if !out.success {
            return Err(format!("interface {iface} does not exist: {}", out.stderr));
        }
        Ok(parse_addresses(&out.stdout))
    }

    /// dnsmasq ignores a range the interface is not on, and fails to bind an interface
    /// with no address: say so before the unit is touched.
    async fn check_pools(&self, config: &DhcpConfig) -> Result<(), String> {
        for s in &config.scopes {
            let addrs = self.addresses(&s.interface).await?;
            if addrs.is_empty() {
                return Err(format!(
                    "interface {} has no IPv4 address; give it one before serving DHCP on it",
                    s.interface
                ));
            }
            let (start, end) = (s.start, s.end);
            if !addrs
                .iter()
                .any(|&(a, p)| in_subnet(start, a, p) && in_subnet(end, a, p))
            {
                let have: Vec<String> = addrs.iter().map(|(a, p)| format!("{a}/{p}")).collect();
                return Err(format!(
                    "the pool {start} to {end} is not inside a subnet of {} ({})",
                    s.interface,
                    have.join(", ")
                ));
            }
        }
        Ok(())
    }

    fn parse(desired: &Value) -> Result<DhcpConfig, String> {
        let c: DhcpConfig = serde_json::from_value(desired.clone())
            .map_err(|e| format!("not a DHCP/DNS configuration: {e}"))?;
        c.validate()?;
        Ok(c)
    }

    /// `--no-ask-password`: an agent that is not allowed to manage units must get an
    /// error, not wait for a password prompt nobody can answer.
    async fn systemctl(&self, args: &[&str]) -> Result<(), String> {
        let mut full = vec!["--no-ask-password"];
        full.extend_from_slice(args);
        let out = self.runner.run("systemctl", &full).await?;
        if out.success {
            return Ok(());
        }
        let why = if out.stderr.contains("not found") || out.stderr.contains("not-found") {
            format!(
                "the unit {UNIT} is not installed (see packaging/systemd/): {}",
                out.stderr
            )
        } else {
            out.stderr
        };
        Err(format!("systemctl {}: {why}", args.join(" ")))
    }

    /// Replaces the config with `text` (after dnsmasq has checked it) and restarts the unit.
    async fn load(&self, text: &str, check: bool) -> Result<(), String> {
        let dir = self
            .paths
            .config
            .parent()
            .ok_or("the config path has no directory")?;
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        let tmp = self.paths.config.with_extension("conf.new");
        std::fs::write(&tmp, text).map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
        if check {
            let tmp_s = tmp.to_string_lossy().into_owned();
            let conf = format!("--conf-file={tmp_s}");
            let checked = self.runner.run("dnsmasq", &["--test", &conf]).await;
            match checked {
                Ok(o) if o.success => {}
                Ok(o) => {
                    let _ = std::fs::remove_file(&tmp);
                    return Err(format!("dnsmasq rejected the configuration: {}", o.stderr));
                }
                Err(e) => {
                    let _ = std::fs::remove_file(&tmp);
                    return Err(e);
                }
            }
        }
        std::fs::rename(&tmp, &self.paths.config)
            .map_err(|e| format!("cannot replace {}: {e}", self.paths.config.display()))?;
        // Start at boot too; the unit's condition is this file.
        self.systemctl(&["enable", UNIT]).await?;
        self.systemctl(&["restart", UNIT]).await
    }

    /// Nothing to serve: no file (so the unit does not start at boot) and the unit stopped.
    async fn unload(&self) -> Result<(), String> {
        match std::fs::remove_file(&self.paths.config) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                return Err(format!(
                    "cannot remove {}: {e}",
                    self.paths.config.display()
                ));
            }
        }
        // A unit that is not installed has nothing running to stop.
        match self.systemctl(&["stop", UNIT]).await {
            Err(e) if e.contains("is not installed") => Ok(()),
            r => r,
        }
    }
}

impl Applier for DnsmasqApplier {
    fn category(&self) -> &'static str {
        "dhcp"
    }

    fn backend(&self) -> &'static str {
        "dnsmasq"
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
                Some(c) => serde_json::from_value(c.clone())
                    .map_err(|e| format!("not a DHCP/DNS configuration: {e}"))?,
                None => DhcpConfig::default(),
            };
            Ok(describe(&have, &want))
        })
    }

    /// The config file as it is, or an empty string when there is none.
    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>> {
        Box::pin(async move {
            match std::fs::read_to_string(&self.paths.config) {
                Ok(t) => Ok(t),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
                Err(e) => Err(format!("cannot read {}: {e}", self.paths.config.display())),
            }
        })
    }

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let config = Self::parse(desired)?;
            if config.is_empty() {
                return self.unload().await;
            }
            self.check_pools(&config).await?;
            self.load(&render(&config, &self.paths.leases), true).await
        })
    }

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            if snapshot.is_empty() {
                self.unload().await
            } else {
                self.load(snapshot, false).await
            }
        })
    }

    /// With a config in place the unit must be running, and stay running for a moment
    /// (a dnsmasq that cannot bind its addresses exits right after it starts).
    fn health(&self) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(async move {
            if !self.paths.config.exists() {
                return Ok(());
            }
            tokio::time::sleep(self.settle).await;
            let out = self
                .runner
                .run("systemctl", &["--no-ask-password", "is-active", UNIT])
                .await?;
            if !out.success {
                return Err(format!("{UNIT} is not running; see `journalctl -u {UNIT}`"));
            }
            // Running is not serving: ask each served interface's own address.
            let text = std::fs::read_to_string(&self.paths.config).unwrap_or_default();
            for iface in text.lines().filter_map(|l| l.strip_prefix("interface=")) {
                let addrs = self.addresses(iface).await?;
                let mut answered = false;
                for &(ip, _) in &addrs {
                    answered |= self.dns.answers(ip).await;
                }
                if !answered {
                    return Err(format!(
                        "dnsmasq does not answer DNS queries on {iface}; see `journalctl -u {UNIT}`"
                    ));
                }
            }
            Ok(())
        })
    }
}

/// Whether `ip` is inside the network `net`/`prefix`.
fn in_subnet(ip: Ipv4Addr, net: Ipv4Addr, prefix: u32) -> bool {
    let mask = u32::MAX.checked_shl(32 - prefix.min(32)).unwrap_or(0);
    u32::from(ip) & mask == u32::from(net) & mask
}

/// The IPv4 addresses in `ip -j -4 addr show` output.
fn parse_addresses(json: &str) -> Vec<(Ipv4Addr, u32)> {
    let Ok(Value::Array(links)) = serde_json::from_str::<Value>(json) else {
        return Vec::new();
    };
    links
        .iter()
        .filter_map(|l| l.get("addr_info")?.as_array())
        .flatten()
        .filter_map(|a| {
            let ip = a.get("local")?.as_str()?.parse().ok()?;
            let prefix = u32::try_from(a.get("prefixlen")?.as_u64()?).ok()?;
            Some((ip, prefix))
        })
        .collect()
}

/// Whether a config file was written by Lanfold. Lanfold never replaces one that was not.
pub fn is_ours(text: &str) -> bool {
    text.lines().next() == Some(MARKER)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::Mutex;

    use lanfold_core::cmd::CmdOutput;
    use serde_json::json;

    use super::*;

    #[derive(Default)]
    struct Scripted {
        calls: Mutex<Vec<String>>,
        fail: Mutex<Option<(&'static str, &'static str)>>, // (program+first arg, stderr)
        /// What `ip -j -4 addr show` prints.
        addrs: Mutex<String>,
    }

    const BR_LAN: &str = r#"[{"addr_info":[{"local":"10.0.0.1","prefixlen":24}]}]"#;

    struct Answers(std::sync::atomic::AtomicBool);

    impl Dns for Answers {
        fn answers(&self, _: Ipv4Addr) -> BoxFuture<'_, bool> {
            Box::pin(async move { self.0.load(std::sync::atomic::Ordering::Relaxed) })
        }
    }

    impl Runner for Scripted {
        fn run<'a>(
            &'a self,
            program: &'static str,
            args: &'a [&'a str],
        ) -> BoxFuture<'a, Result<CmdOutput, String>> {
            Box::pin(async move {
                let line = format!("{program} {}", args.join(" "));
                self.calls.lock().unwrap().push(line.clone());
                let fail = *self.fail.lock().unwrap();
                match fail {
                    Some((prefix, stderr)) if line.starts_with(prefix) => Ok(CmdOutput {
                        success: false,
                        stdout: String::new(),
                        stderr: stderr.to_owned(),
                    }),
                    _ => Ok(CmdOutput {
                        success: true,
                        stdout: if program == "ip" {
                            self.addrs.lock().unwrap().clone()
                        } else {
                            String::new()
                        },
                        stderr: String::new(),
                    }),
                }
            })
        }
    }

    struct Rig {
        dir: PathBuf,
        runner: Arc<Scripted>,
        dns: Arc<Answers>,
        applier: DnsmasqApplier,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn rig() -> Rig {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "lf-dnsmasq-{}-{}",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let runner = Arc::new(Scripted::default());
        *runner.addrs.lock().unwrap() = BR_LAN.to_owned();
        let dns = Arc::new(Answers(true.into()));
        let applier = DnsmasqApplier::with_dns(
            Paths {
                config: dir.join("dnsmasq/lanfold.conf"),
                leases: dir.join("leases"),
            },
            runner.clone(),
            Duration::ZERO,
            dns.clone(),
        );
        Rig {
            dir,
            runner,
            dns,
            applier,
        }
    }

    fn lan() -> Value {
        json!({"scopes": [{"interface": "br-lan", "start": "10.0.0.100", "end": "10.0.0.249", "lease_secs": 3600}]})
    }

    impl Rig {
        fn calls(&self) -> Vec<String> {
            let all = std::mem::take(&mut *self.runner.calls.lock().unwrap());
            all.into_iter().filter(|c| !c.starts_with("ip ")).collect()
        }
        fn conf(&self) -> Option<String> {
            std::fs::read_to_string(&self.applier.paths.config).ok()
        }
    }

    #[tokio::test]
    async fn apply_checks_then_writes_enables_and_restarts() {
        let r = rig();
        r.applier.apply(&lan()).await.unwrap();
        let calls = r.calls();
        assert!(
            calls[0].starts_with("dnsmasq --test --conf-file="),
            "{calls:?}"
        );
        assert_eq!(
            calls[1..],
            [
                format!("systemctl --no-ask-password enable {UNIT}"),
                format!("systemctl --no-ask-password restart {UNIT}")
            ]
        );
        let conf = r.conf().unwrap();
        assert!(is_ours(&conf) && conf.contains("dhcp-range=set:s0,10.0.0.100,10.0.0.249,3600"));
        assert!(
            !r.applier.paths.config.with_extension("conf.new").exists(),
            "no temp file left"
        );
    }

    #[tokio::test]
    async fn a_config_dnsmasq_rejects_never_replaces_the_good_one() {
        let r = rig();
        r.applier.apply(&lan()).await.unwrap();
        let before = r.conf().unwrap();
        r.calls();
        *r.runner.fail.lock().unwrap() = Some(("dnsmasq", "bad option at line 9"));
        let mut other = lan();
        other["scopes"][0]["lease_secs"] = json!(7200);
        let e = r.applier.apply(&other).await.unwrap_err();
        assert!(
            e.contains("dnsmasq rejected the configuration: bad option"),
            "{e}"
        );
        assert_eq!(r.conf().unwrap(), before);
        assert_eq!(r.calls().len(), 1, "nothing was restarted");
    }

    #[tokio::test]
    async fn nothing_to_serve_removes_the_file_and_stops_the_unit() {
        let r = rig();
        r.applier.apply(&lan()).await.unwrap();
        r.calls();
        r.applier.apply(&json!({})).await.unwrap();
        assert!(r.conf().is_none());
        assert_eq!(
            r.calls(),
            [format!("systemctl --no-ask-password stop {UNIT}")]
        );
        // And again with no file: still fine.
        r.applier.apply(&json!({"scopes": []})).await.unwrap();
    }

    #[tokio::test]
    async fn snapshot_and_restore_round_trip_including_no_config() {
        let r = rig();
        assert_eq!(r.applier.snapshot().await.unwrap(), "");
        r.applier.apply(&lan()).await.unwrap();
        let snap = r.applier.snapshot().await.unwrap();
        assert!(is_ours(&snap));
        let mut other = lan();
        other["scopes"][0]["end"] = json!("10.0.0.200");
        r.applier.apply(&other).await.unwrap();
        r.calls();
        r.applier.restore(&snap).await.unwrap();
        assert_eq!(r.conf().unwrap(), snap);
        assert_eq!(
            r.calls(),
            [
                format!("systemctl --no-ask-password enable {UNIT}"),
                format!("systemctl --no-ask-password restart {UNIT}")
            ],
            "restoring does not re-test"
        );
        r.applier.restore("").await.unwrap();
        assert!(r.conf().is_none());
    }

    #[tokio::test]
    async fn a_missing_unit_says_how_to_fix_it() {
        let r = rig();
        *r.runner.fail.lock().unwrap() =
            Some(("systemctl", "Unit lanfold-dnsmasq.service not found."));
        let e = r.applier.apply(&lan()).await.unwrap_err();
        assert!(
            e.contains("is not installed (see packaging/systemd/)"),
            "{e}"
        );
    }

    #[tokio::test]
    async fn rolling_back_to_nothing_works_without_the_unit() {
        let r = rig();
        *r.runner.fail.lock().unwrap() =
            Some(("systemctl", "Unit lanfold-dnsmasq.service not found."));
        r.applier.restore("").await.unwrap();
    }

    #[tokio::test]
    async fn health_needs_the_unit_only_when_there_is_a_config() {
        let r = rig();
        *r.runner.fail.lock().unwrap() = Some(("systemctl --no-ask-password is-active", ""));
        r.applier.health().await.unwrap(); // nothing configured: nothing to be unhealthy
        r.applier.apply(&lan()).await.unwrap();
        let e = r.applier.health().await.unwrap_err();
        assert!(e.contains("is not running"), "{e}");
        *r.runner.fail.lock().unwrap() = None;
        r.applier.health().await.unwrap();
    }

    #[tokio::test]
    async fn invalid_input_is_refused_before_anything_runs() {
        let r = rig();
        let e = r
            .applier
            .apply(&json!({"scopes": [{"interface": "a\nb", "start": "10.0.0.1", "end": "10.0.0.2", "lease_secs": 3600}]}))
            .await
            .unwrap_err();
        assert!(e.contains("not an interface name"), "{e}");
        assert!(r.calls().is_empty() && r.conf().is_none());
        assert!(r.applier.validate(&json!({"scopes": "x"})).is_err());
    }

    #[tokio::test]
    async fn describe_uses_the_shared_plan_lines() {
        let r = rig();
        let lines = r.applier.describe(None, &lan()).await.unwrap();
        assert_eq!(
            lines,
            ["br-lan: DHCP server, 10.0.0.100 to 10.0.0.249, leases of 1 h"]
        );
    }

    #[tokio::test]
    async fn a_pool_the_interface_is_not_on_is_refused_before_the_unit_is_touched() {
        let r = rig();
        let elsewhere = json!({"scopes": [{"interface": "br-lan", "start": "10.9.0.100", "end": "10.9.0.200", "lease_secs": 3600}]});
        let e = r.applier.apply(&elsewhere).await.unwrap_err();
        assert!(
            e.contains("not inside a subnet of br-lan (10.0.0.1/24)"),
            "{e}"
        );
        // A range that starts inside the subnet and ends outside it is no better.
        let straddling = json!({"scopes": [{"interface": "br-lan", "start": "10.0.0.200", "end": "10.0.1.20", "lease_secs": 3600}]});
        assert!(r.applier.apply(&straddling).await.is_err());
        assert!(r.conf().is_none());
        assert!(r.calls().is_empty(), "no unit command ran");
    }

    #[tokio::test]
    async fn an_interface_without_an_address_or_that_does_not_exist_is_refused() {
        let r = rig();
        *r.runner.addrs.lock().unwrap() = r#"[{"addr_info":[]}]"#.to_owned();
        let e = r.applier.apply(&lan()).await.unwrap_err();
        assert!(e.contains("has no IPv4 address"), "{e}");
        *r.runner.fail.lock().unwrap() = Some(("ip ", "Device does not exist."));
        let e = r.applier.apply(&lan()).await.unwrap_err();
        assert!(e.contains("does not exist"), "{e}");
    }

    #[tokio::test]
    async fn a_running_unit_that_does_not_answer_is_unhealthy() {
        let r = rig();
        r.applier.apply(&lan()).await.unwrap();
        r.applier.health().await.unwrap();
        r.dns.0.store(false, std::sync::atomic::Ordering::Relaxed);
        let e = r.applier.health().await.unwrap_err();
        assert!(e.contains("does not answer DNS queries on br-lan"), "{e}");
    }
}
