//! The Multi-WAN backend with the real `ip` and the real monitor, on veth pairs inside a
//! private network namespace (`tests/e2e/wan.sh` sets it up and sets `LANFOLD_TEST_WAN=1`;
//! without it nothing happens, so a plain `cargo test` never touches a route).
#![allow(clippy::unwrap_used)]
#![cfg(target_os = "linux")]

use std::process::Command;
use std::sync::Arc;

use lanfold_backend_wan::{Monitor, Shared, SystemRunner, WanApplier};
use lanfold_core::apply::Applier;
use serde_json::json;

fn ip(args: &[&str]) -> String {
    let o = Command::new("ip").args(args).output().unwrap();
    String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr)
}

/// Runs `ip` in the namespace of the far ends (its holder process id is in the variable).
fn far(args: &[&str]) {
    let pid = std::env::var("LANFOLD_TEST_WAN").unwrap();
    let ok = Command::new("nsenter")
        .args(["-t", &pid, "-n", "ip"])
        .args(args)
        .status()
        .unwrap()
        .success();
    assert!(ok, "far ip {args:?}");
}

fn ours() -> String {
    ip(&["-4", "route", "show", "proto", "99"])
}

fn config(mode: &str) -> serde_json::Value {
    // The health targets are the gateways: they answer on the far end of each veth.
    json!({"mode": mode,
           "wans": [
             {"interface": "wan0", "gateway": "10.80.0.1", "priority": 1, "weight": 70, "enabled": true},
             {"interface": "wan1", "gateway": "10.80.1.1", "priority": 2, "weight": 30, "enabled": true}],
           "health": {"targets": ["10.80.0.1", "10.80.1.1"], "interval_s": 2, "fail_count": 1, "recover_count": 1}})
}

#[tokio::test]
async fn routes_follow_the_configuration_and_the_monitor() {
    if std::env::var_os("LANFOLD_TEST_WAN").is_none() {
        eprintln!("skipped: run it through tests/e2e/wan.sh");
        return;
    }
    let shared = Shared::default();
    let applier = WanApplier::new(shared.clone());
    let before = applier.snapshot().await.unwrap();

    applier.apply(&config("failover")).await.unwrap();
    applier.health().await.unwrap();
    let r = ours();
    assert!(
        r.contains("default via 10.80.0.1 dev wan0")
            && r.contains("default via 10.80.1.1 dev wan1"),
        "{r}"
    );
    assert!(r.contains("metric 11") && r.contains("metric 12"), "{r}");

    // wan0's far end goes away: the monitor takes its route out, and puts it back.
    let m = Monitor::new(shared.clone(), Arc::new(SystemRunner));
    assert!(!m.tick().await.unwrap(), "both answer");
    far(&["link", "set", "lan0", "down"]);
    assert!(m.tick().await.unwrap(), "one failed round is enough here");
    let r = ours();
    assert!(!r.contains("dev wan0") && r.contains("dev wan1"), "{r}");
    far(&["link", "set", "lan0", "up"]);
    std::thread::sleep(std::time::Duration::from_millis(500));
    assert!(m.tick().await.unwrap());
    assert!(ours().contains("dev wan0"));

    applier.apply(&config("load_balance")).await.unwrap();
    let r = ours();
    assert!(r.contains("weight 70") && r.contains("weight 30"), "{r}");
    assert_eq!(r.matches("default").count(), 1, "{r}");

    // Rolling back to nothing leaves no route of ours, and nobody else's was touched.
    ip(&[
        "route",
        "add",
        "192.0.2.0/24",
        "via",
        "10.80.0.1",
        "dev",
        "wan0",
    ]);
    applier.restore(&before).await.unwrap();
    assert_eq!(ours().trim(), "", "{}", ours());
    assert!(ip(&["-4", "route", "show"]).contains("192.0.2.0/24"));
}
