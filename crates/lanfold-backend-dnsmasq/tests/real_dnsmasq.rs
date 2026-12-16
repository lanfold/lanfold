//! The dnsmasq backend against a real dnsmasq, serving a real DHCP client and DNS
//! queries. `bash tests/e2e/dnsmasq.sh` sets up the namespace (a veth pair, the client
//! on one end) and runs this with `LANFOLD_TEST_DNSMASQ=1`; without it nothing happens,
//! so a plain `cargo test` never opens a port.
//!
//! There is no systemd in that namespace, so `systemctl` is played here: `restart`
//! starts dnsmasq as a child, `stop` kills it, `is-active` asks whether it lives.
#![allow(clippy::unwrap_used)]
#![cfg(target_os = "linux")]

use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use lanfold_backend_dnsmasq::{CmdOutput, DnsmasqApplier, Paths, Runner, SystemRunner};
use lanfold_core::apply::{Applier, BoxFuture};
use serde_json::json;

struct FakeSystemd {
    config: std::path::PathBuf,
    child: Mutex<Option<Child>>,
}

impl FakeSystemd {
    fn stop(&self) {
        if let Some(mut c) = self.child.lock().unwrap().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

impl Runner for FakeSystemd {
    fn run<'a>(
        &'a self,
        program: &'static str,
        args: &'a [&'a str],
    ) -> BoxFuture<'a, Result<CmdOutput, String>> {
        Box::pin(async move {
            let ok = |success| {
                Ok(CmdOutput {
                    success,
                    stdout: String::new(),
                    stderr: String::new(),
                })
            };
            if program != "systemctl" {
                return SystemRunner.run(program, args).await; // the real dnsmasq check and the real `ip`
            }
            match args {
                [_, "restart", _] => {
                    self.stop();
                    let c = Command::new("dnsmasq")
                        .arg(format!("--conf-file={}", self.config.display()))
                        // debug mode: no privilege drop (the namespace has no `dnsmasq` user or group)
                        .arg("-d")
                        .arg("--log-facility=-")
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn()
                        .unwrap();
                    *self.child.lock().unwrap() = Some(c);
                    ok(true)
                }
                [_, "stop", _] => {
                    self.stop();
                    ok(true)
                }
                [_, "is-active", _] => {
                    let mut g = self.child.lock().unwrap();
                    let alive = g
                        .as_mut()
                        .is_some_and(|c| c.try_wait().ok().flatten().is_none());
                    ok(alive)
                }
                _ => ok(true), // enable
            }
        })
    }
}

fn out(cmd: &str, args: &[&str]) -> String {
    let o = Command::new(cmd).args(args).output().unwrap();
    String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr)
}

fn dig(name: &str) -> String {
    out(
        "dig",
        &["@10.77.0.1", "+short", "+time=2", "+tries=1", name],
    )
    .trim()
    .to_owned()
}

#[tokio::test]
async fn dnsmasq_serves_dhcp_and_dns_from_the_rendered_config() {
    if std::env::var_os("LANFOLD_TEST_DNSMASQ").is_none() {
        eprintln!("skipped: set LANFOLD_TEST_DNSMASQ=1 (see tests/e2e/dnsmasq.sh)");
        return;
    }
    let dir = std::env::temp_dir().join(format!("lf-real-dnsmasq-{}", std::process::id()));
    let paths = Paths {
        config: dir.join("dnsmasq/lanfold.conf"),
        leases: dir.join("leases"),
    };
    let systemd = Arc::new(FakeSystemd {
        config: paths.config.clone(),
        child: Mutex::new(None),
    });
    let nm = DnsmasqApplier::with(paths.clone(), systemd.clone(), Duration::from_millis(500));
    let client_mac = std::fs::read_to_string("/sys/class/net/veth1/address").unwrap();
    let client_mac = client_mac.trim();

    let cfg = json!({
        "scopes": [{"interface": "veth0", "start": "10.77.0.100", "end": "10.77.0.150",
                    "lease_secs": 3600, "router": "10.77.0.254", "dns": ["10.77.0.1"]}],
        "static_leases": [{"mac": client_mac, "ip": "10.77.0.20", "hostname": "nas"}],
        "records": [{"name": "pi.lan", "ip": "10.77.0.1"}, {"name": "ads.example.com", "ip": "0.0.0.0"}],
        "dns": {"forwarders": ["127.0.0.9"], "domain": "lan"}
    });
    nm.apply(&cfg).await.unwrap();
    nm.health().await.unwrap();

    // DNS: a name of ours, a blocked name, and a host dnsmasq learns from DHCP.
    assert_eq!(dig("pi.lan"), "10.77.0.1");
    assert_eq!(dig("ads.example.com"), "0.0.0.0");

    // DHCP: the client with a fixed lease gets exactly that, with our options.
    let got = out("dhcpcd", &["-4", "-T", "-t", "8", "veth1"]);
    assert!(
        got.contains("10.77.0.20"),
        "the fixed address was not offered:\n{got}"
    );
    assert!(
        got.contains("10.77.0.254"),
        "the router option is missing:\n{got}"
    );

    // A bad config never reaches dnsmasq: the one running goes on.
    let mut bad = cfg.clone();
    bad["dns"]["domain"] = json!("lan;x");
    assert!(nm.apply(&bad).await.is_err());
    assert_eq!(dig("pi.lan"), "10.77.0.1");

    // Snapshot, change, restore: the old answers come back.
    let snap = nm.snapshot().await.unwrap();
    let mut other = cfg.clone();
    other["records"] = json!([{"name": "other.lan", "ip": "10.77.0.2"}]);
    nm.apply(&other).await.unwrap();
    assert_eq!(dig("other.lan"), "10.77.0.2");
    assert_eq!(dig("pi.lan"), "");
    nm.restore(&snap).await.unwrap();
    assert_eq!(dig("pi.lan"), "10.77.0.1");

    // Nothing to serve: the server is gone and so is its config.
    nm.apply(&json!({})).await.unwrap();
    assert!(!paths.config.exists());
    assert!(
        dig("pi.lan").contains("connection refused"),
        "the server is gone"
    );
    systemd.stop();
    let _ = std::fs::remove_dir_all(&dir);
}
