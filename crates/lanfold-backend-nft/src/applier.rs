//! The nftables backend of the apply engine.

use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use lanfold_core::apply::{Applier, BoxFuture};
use lanfold_core::health::{NetworkHealth, PROC_ROUTE};
use lanfold_proto::firewall::FirewallConfig;
use serde_json::Value;
use tokio::io::AsyncWriteExt;

use crate::render::{TABLE, render};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CmdOutput {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Runs `nft`. A trait so tests can script the answers.
pub trait Runner: Send + Sync {
    fn run<'a>(
        &'a self,
        args: &'a [&'a str],
        stdin: Option<&'a str>,
    ) -> BoxFuture<'a, Result<CmdOutput, String>>;
}

/// The real thing: `nft` from `$PATH`, an argument array, a time limit.
#[derive(Debug, Clone)]
pub struct SystemRunner {
    program: String,
}

impl SystemRunner {
    pub fn new(program: impl Into<String>) -> Self {
        Self {
            program: program.into(),
        }
    }
}

impl Default for SystemRunner {
    fn default() -> Self {
        Self::new("nft")
    }
}

impl Runner for SystemRunner {
    fn run<'a>(
        &'a self,
        args: &'a [&'a str],
        stdin: Option<&'a str>,
    ) -> BoxFuture<'a, Result<CmdOutput, String>> {
        Box::pin(async move {
            let mut child = tokio::process::Command::new(&self.program)
                .args(args)
                .stdin(if stdin.is_some() {
                    Stdio::piped()
                } else {
                    Stdio::null()
                })
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .spawn()
                .map_err(|e| format!("cannot run {}: {e}", self.program))?;
            if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
                pipe.write_all(text.as_bytes())
                    .await
                    .map_err(|e| format!("cannot send the ruleset to nft: {e}"))?;
                // Dropping the pipe closes it: nft reads until end of input.
            }
            let out = tokio::time::timeout(Duration::from_secs(20), child.wait_with_output())
                .await
                .map_err(|_| "nft did not finish in 20 seconds".to_owned())?
                .map_err(|e| e.to_string())?;
            Ok(CmdOutput {
                success: out.status.success(),
                stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&out.stderr).trim().to_owned(),
            })
        })
    }
}

/// How long a rule change gets to let the gateway and the resolver answer again.
const SETTLE: Duration = Duration::from_secs(2);

/// Firewall category: owns `table inet lanfold` and nothing else.
pub struct NftApplier {
    runner: Arc<dyn Runner>,
    /// A ruleset that cuts the machine off from its gateway or its resolver is
    /// as broken as one that is not loaded.
    health: NetworkHealth,
}

impl std::fmt::Debug for NftApplier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NftApplier").finish_non_exhaustive()
    }
}

impl NftApplier {
    /// With a scripted `nft`; only the default route is checked, so tests never probe the network.
    pub fn new(runner: Arc<dyn Runner>) -> Self {
        Self {
            runner,
            health: NetworkHealth::route_only(PROC_ROUTE.into(), SETTLE),
        }
    }

    /// This machine: the real `nft`, and the gateway and resolver must keep answering.
    pub fn system() -> Self {
        Self {
            runner: Arc::new(SystemRunner::default()),
            health: NetworkHealth::system(SETTLE),
        }
    }

    async fn run(&self, args: &[&str], stdin: Option<&str>) -> Result<CmdOutput, String> {
        self.runner.run(args, stdin).await
    }

    /// Feeds a script to nft; `check_only` validates it without changing anything.
    async fn load(&self, script: &str, check_only: bool) -> Result<(), String> {
        let args: &[&str] = if check_only {
            &["-c", "-f", "-"]
        } else {
            &["-f", "-"]
        };
        let out = self.run(args, Some(script)).await?;
        if out.success {
            Ok(())
        } else {
            Err(if out.stderr.is_empty() {
                "nft failed".to_owned()
            } else {
                out.stderr
            })
        }
    }
}

fn parse(desired: &Value) -> Result<FirewallConfig, String> {
    serde_json::from_value(desired.clone())
        .map_err(|e| format!("not a firewall configuration: {e}"))
}

fn replace_script(body: &str) -> String {
    format!("add table {TABLE}\ndelete table {TABLE}\n{body}")
}

impl Applier for NftApplier {
    fn category(&self) -> &'static str {
        "firewall"
    }

    fn validate(&self, desired: &Value) -> Result<(), String> {
        parse(desired)?.validate()
    }

    fn describe<'a>(
        &'a self,
        current: Option<&'a Value>,
        desired: &'a Value,
    ) -> BoxFuture<'a, Result<Vec<String>, String>> {
        Box::pin(async move {
            let new = parse(desired)?;
            let old = current.and_then(|c| parse(c).ok());
            let mut lines = Vec::new();
            let mut diff =
                |kind: &str, old_items: Vec<(&str, String)>, new_items: Vec<(&str, String)>| {
                    for (id, name) in &new_items {
                        match old_items.iter().find(|(i, _)| i == id) {
                            None => lines.push(format!("add {kind} {name}")),
                            Some((_, n)) if n != name => {
                                lines.push(format!("rename {kind} {n} -> {name}"))
                            }
                            _ => {}
                        }
                    }
                    for (id, name) in &old_items {
                        if !new_items.iter().any(|(i, _)| i == id) {
                            lines.push(format!("remove {kind} {name}"));
                        }
                    }
                };
            let empty = FirewallConfig {
                defaults: new.defaults.clone(),
                zones: vec![],
                rules: vec![],
                port_forwards: vec![],
                nat: vec![],
                custom: String::new(),
            };
            let o = old.as_ref().unwrap_or(&empty);
            diff(
                "zone",
                o.zones
                    .iter()
                    .map(|z| (z.id.as_str(), z.name.clone()))
                    .collect(),
                new.zones
                    .iter()
                    .map(|z| (z.id.as_str(), z.name.clone()))
                    .collect(),
            );
            diff(
                "rule",
                o.rules
                    .iter()
                    .map(|r| (r.id.as_str(), r.name.clone()))
                    .collect(),
                new.rules
                    .iter()
                    .map(|r| (r.id.as_str(), r.name.clone()))
                    .collect(),
            );
            diff(
                "port forward",
                o.port_forwards
                    .iter()
                    .map(|r| (r.id.as_str(), r.name.clone()))
                    .collect(),
                new.port_forwards
                    .iter()
                    .map(|r| (r.id.as_str(), r.name.clone()))
                    .collect(),
            );
            diff(
                "NAT rule",
                o.nat
                    .iter()
                    .map(|r| (r.id.as_str(), r.name.clone()))
                    .collect(),
                new.nat
                    .iter()
                    .map(|r| (r.id.as_str(), r.name.clone()))
                    .collect(),
            );
            if old.as_ref().is_some_and(|o| o.defaults != new.defaults) {
                lines.push("change the default policies".to_owned());
            }
            if old.as_ref().is_some_and(|o| o.custom != new.custom) {
                lines.push("change the custom rules".to_owned());
            }
            if old.is_none() {
                lines.push(format!("create {TABLE}"));
            } else if lines.is_empty() {
                lines.push(format!("rewrite {TABLE} with the same content"));
            }
            Ok(lines)
        })
    }

    /// Our table as nft prints it, or an empty string when it does not exist.
    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>> {
        Box::pin(async move {
            let out = self
                .run(&["list", "table", "inet", "lanfold"], None)
                .await?;
            if out.success {
                return Ok(out.stdout);
            }
            if out.stderr.contains("No such file or directory") {
                return Ok(String::new());
            }
            Err(out.stderr)
        })
    }

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let cfg = parse(desired)?;
            cfg.validate()?;
            let script = render(&cfg);
            self.health.remember().await;
            // Let nft check the whole script first: a syntax error must never
            // reach the kernel half-way through.
            self.load(&script, true)
                .await
                .map_err(|e| format!("nft rejected the ruleset: {e}"))?;
            self.load(&script, false).await
        })
    }

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move { self.load(&replace_script(snapshot), false).await })
    }

    fn health(&self) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(async move {
            let out = self
                .run(&["list", "table", "inet", "lanfold"], None)
                .await?;
            if !out.success {
                return Err(format!("{TABLE} is not loaded: {}", out.stderr));
            }
            self.health.wait().await
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use lanfold_proto::firewall::{Defaults, Policy, Zone};
    use serde_json::json;

    use super::*;

    type Answer = Box<dyn Fn(&[&str]) -> CmdOutput + Send + Sync>;

    /// Scripted `nft`: records every call and answers from a closure.
    struct Scripted {
        calls: Mutex<Vec<(Vec<String>, Option<String>)>>,
        answer: Answer,
    }

    impl Scripted {
        fn new(answer: impl Fn(&[&str]) -> CmdOutput + Send + Sync + 'static) -> Arc<Self> {
            Arc::new(Self {
                calls: Mutex::new(Vec::new()),
                answer: Box::new(answer),
            })
        }

        fn calls(&self) -> Vec<(Vec<String>, Option<String>)> {
            self.calls.lock().expect("lock").clone()
        }
    }

    impl Runner for Scripted {
        fn run<'a>(
            &'a self,
            args: &'a [&'a str],
            stdin: Option<&'a str>,
        ) -> BoxFuture<'a, Result<CmdOutput, String>> {
            self.calls.lock().expect("lock").push((
                args.iter().map(|s| (*s).to_owned()).collect(),
                stdin.map(str::to_owned),
            ));
            let out = (self.answer)(args);
            Box::pin(async move { Ok(out) })
        }
    }

    fn ok(stdout: &str) -> CmdOutput {
        CmdOutput {
            success: true,
            stdout: stdout.into(),
            stderr: String::new(),
        }
    }

    fn err(stderr: &str) -> CmdOutput {
        CmdOutput {
            success: false,
            stdout: String::new(),
            stderr: stderr.into(),
        }
    }

    fn config() -> Value {
        serde_json::to_value(FirewallConfig {
            defaults: Defaults {
                syn_flood: false,
                drop_invalid: true,
                input: Policy::Drop,
                output: Policy::Accept,
                forward: Policy::Drop,
            },
            zones: vec![Zone {
                id: "z1".into(),
                name: "lan".into(),
                interfaces: vec!["eth1".into()],
                input: Policy::Accept,
                output: Policy::Accept,
                forward: Policy::Drop,
                forwardings: vec![],
                masquerade: false,
                mss_clamp: false,
            }],
            rules: vec![],
            port_forwards: vec![],
            nat: vec![],
            custom: String::new(),
        })
        .expect("json")
    }

    #[tokio::test]
    async fn apply_checks_the_script_before_loading_it() {
        let nft = Scripted::new(|_| ok(""));
        let a = NftApplier::new(nft.clone());
        a.apply(&config()).await.expect("apply");
        let calls = nft.calls();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, ["-c", "-f", "-"]);
        assert_eq!(calls[1].0, ["-f", "-"]);
        assert_eq!(
            calls[0].1, calls[1].1,
            "the same script is checked and loaded"
        );
        let script = calls[1].1.clone().expect("script");
        assert!(
            script.starts_with("# Generated by Lanfold")
                && script.contains(
                    "add table inet lanfold\ndelete table inet lanfold\ntable inet lanfold {"
                )
        );
    }

    #[tokio::test]
    async fn a_script_nft_rejects_is_never_loaded() {
        let nft = Scripted::new(|args| {
            if args.contains(&"-c") {
                err("Error: syntax error")
            } else {
                ok("")
            }
        });
        let a = NftApplier::new(nft.clone());
        let e = a.apply(&config()).await.expect_err("rejected");
        assert!(
            e.contains("nft rejected the ruleset") && e.contains("syntax error"),
            "{e}"
        );
        assert!(
            nft.calls()
                .iter()
                .all(|(args, _)| args.contains(&"-c".to_owned())),
            "only the dry run ran"
        );
    }

    #[tokio::test]
    async fn invalid_configs_never_reach_nft() {
        let nft = Scripted::new(|_| ok(""));
        let a = NftApplier::new(nft.clone());
        let mut bad = config();
        bad["custom"] = json!("flush ruleset");
        assert!(a.validate(&bad).is_err());
        assert!(a.apply(&bad).await.is_err());
        assert!(a.apply(&json!({"nonsense": true})).await.is_err());
        assert!(
            nft.calls().is_empty(),
            "nft was not called: {:?}",
            nft.calls()
        );
    }

    #[tokio::test]
    async fn snapshot_distinguishes_a_missing_table_from_a_failure() {
        let listing = "table inet lanfold {\n\tchain input {\n\t}\n}\n";
        let a = NftApplier::new(Scripted::new(move |_| ok(listing)));
        assert_eq!(a.snapshot().await.expect("snap"), listing);
        let a = NftApplier::new(Scripted::new(|_| {
            err("Error: No such file or directory\nlist table inet lanfold")
        }));
        assert_eq!(a.snapshot().await.expect("absent is fine"), "");
        let a = NftApplier::new(Scripted::new(|_| err("Operation not permitted")));
        assert!(
            a.snapshot().await.is_err(),
            "a permission problem must not look like an empty table"
        );
    }

    #[tokio::test]
    async fn restore_replaces_our_table_and_nothing_else() {
        let nft = Scripted::new(|_| ok(""));
        let a = NftApplier::new(nft.clone());
        let snap = "table inet lanfold {\n\tchain input {\n\t}\n}\n";
        a.restore(snap).await.expect("restore");
        a.restore("").await.expect("restore to absent");
        let calls = nft.calls();
        assert_eq!(
            calls[0].1.as_deref(),
            Some(format!("add table inet lanfold\ndelete table inet lanfold\n{snap}").as_str())
        );
        assert_eq!(
            calls[1].1.as_deref(),
            Some("add table inet lanfold\ndelete table inet lanfold\n"),
            "absent before: remove ours"
        );
        for (args, script) in &calls {
            assert_eq!(args, &["-f", "-"]);
            for l in script
                .as_deref()
                .unwrap_or("")
                .lines()
                .filter(|l| l.starts_with("add ") || l.starts_with("delete "))
            {
                assert!(l.ends_with("inet lanfold"), "{l}");
            }
        }
    }

    #[tokio::test]
    async fn health_needs_the_table() {
        assert!(
            NftApplier::new(Scripted::new(|_| ok("table inet lanfold {}")))
                .health()
                .await
                .is_ok()
        );
        let e = NftApplier::new(Scripted::new(|_| err("No such file or directory")))
            .health()
            .await
            .expect_err("gone");
        assert!(e.contains("inet lanfold is not loaded"), "{e}");
    }

    struct Answers(std::sync::atomic::AtomicBool);

    impl lanfold_core::health::Probes for Answers {
        fn gateway_answers(&self, _: std::net::Ipv4Addr) -> BoxFuture<'_, bool> {
            Box::pin(async { true })
        }
        fn dns_answers<'a>(&'a self, _: &'a [std::net::IpAddr]) -> BoxFuture<'a, bool> {
            Box::pin(async { self.0.load(std::sync::atomic::Ordering::Relaxed) })
        }
    }

    #[tokio::test]
    async fn a_ruleset_that_cuts_the_resolver_off_is_unhealthy() {
        let dir = std::env::temp_dir().join(format!("lf-nft-health-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("test setup");
        std::fs::write(
            dir.join("route"),
            "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT\n\
             eth0\t00000000\t0102A8C0\t0003\t0\t0\t0\t00000000\t0\t0\t0\n",
        )
        .expect("test setup");
        std::fs::write(dir.join("resolv.conf"), "nameserver 192.168.2.1\n").expect("test setup");
        let dns = Arc::new(Answers(true.into()));
        let a = NftApplier {
            runner: Scripted::new(|_| ok("table inet lanfold {}")),
            health: NetworkHealth::with(
                dir.join("route"),
                dir.join("resolv.conf"),
                Duration::ZERO,
                dns.clone(),
            ),
        };
        a.apply(&config()).await.expect("test setup"); // remembers that DNS answered
        a.health().await.expect("test setup");
        dns.0.store(false, std::sync::atomic::Ordering::Relaxed);
        let e = a.health().await.expect_err("cut off");
        assert!(e.contains("DNS resolver stopped answering"), "{e}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn describe_lists_adds_removes_and_renames() {
        let a = NftApplier::new(Scripted::new(|_| ok("")));
        let old = config();
        let mut new = config();
        new["rules"] = json!([{"id": "r1", "name": "Allow-SSH", "enabled": true, "action": "accept", "proto": "tcp", "dst_ports": [{"from": 22, "to": 22}]}]);
        let first = a.describe(None, &old).await.expect("describe");
        assert!(
            first.iter().any(|l| l == "add zone lan")
                && first.iter().any(|l| l.starts_with("create inet lanfold")),
            "{first:?}"
        );
        let diff = a.describe(Some(&old), &new).await.expect("describe");
        assert_eq!(diff, ["add rule Allow-SSH"]);
        let back = a.describe(Some(&new), &old).await.expect("describe");
        assert_eq!(back, ["remove rule Allow-SSH"]);
        let same = a.describe(Some(&old), &old).await.expect("describe");
        assert_eq!(same, ["rewrite inet lanfold with the same content"]);
        new["rules"][0]["name"] = json!("Allow-SSH-LAN");
        assert!(a.describe(Some(&old), &json!(null)).await.is_err());
        let renamed_old = {
            let mut o = old.clone();
            o["rules"] =
                json!([{"id": "r1", "name": "Allow-SSH", "enabled": true, "action": "accept"}]);
            o
        };
        assert_eq!(
            a.describe(Some(&renamed_old), &new)
                .await
                .expect("describe"),
            ["rename rule Allow-SSH -> Allow-SSH-LAN"]
        );
    }
}
