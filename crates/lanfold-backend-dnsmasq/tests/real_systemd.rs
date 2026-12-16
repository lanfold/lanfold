//! The dnsmasq backend with the real `systemctl` and the real `lanfold-dnsmasq.service`.
//! `sudo bash tests/e2e/systemd.sh` installs the unit, makes a dummy link to serve on and
//! cleans up afterwards; without `LANFOLD_TEST_SYSTEMD=1` this does nothing.
#![allow(clippy::unwrap_used)]
#![cfg(target_os = "linux")]

use std::process::Command;

use lanfold_backend_dnsmasq::{DnsmasqApplier, Paths};
use lanfold_core::apply::Applier;
use serde_json::json;

fn out(program: &str, args: &[&str]) -> String {
    let o = Command::new(program).args(args).output().unwrap();
    String::from_utf8_lossy(&o.stdout).trim().to_owned()
}

#[tokio::test]
async fn the_real_unit_serves_dns_and_stops_when_nothing_is_left_to_serve() {
    if std::env::var_os("LANFOLD_TEST_SYSTEMD").is_none() {
        eprintln!("skipped: set LANFOLD_TEST_SYSTEMD=1 (see tests/e2e/systemd.sh)");
        return;
    }
    let paths = Paths::default();
    let applier = DnsmasqApplier::new(paths.clone());
    let cfg = json!({
        "scopes": [{"interface": "lfdummy0", "start": "10.99.0.100", "end": "10.99.0.150", "lease_secs": 3600}],
        "records": [{"name": "t.lan", "ip": "10.99.0.1"}],
        "dns": {"forwarders": ["127.0.0.9"]}
    });
    let before = applier.snapshot().await.unwrap();
    assert_eq!(
        before, "",
        "the test needs a machine with no Lanfold dnsmasq config"
    );

    applier.apply(&cfg).await.unwrap();
    applier.health().await.unwrap();
    let unit = "lanfold-dnsmasq.service";
    assert_eq!(out("systemctl", &["is-active", unit]), "active");
    assert_eq!(out("systemctl", &["is-enabled", unit]), "enabled");
    let dig = out(
        "dig",
        &["@10.99.0.1", "+short", "+time=2", "+tries=1", "t.lan"],
    );
    assert_eq!(dig, "10.99.0.1");

    // Rolling back to nothing: the unit stops and the config is gone. It stays enabled, but
    // its ConditionPathExists keeps it from starting, at boot or by hand.
    applier.restore(&before).await.unwrap();
    assert_eq!(out("systemctl", &["is-active", unit]), "inactive");
    assert!(!paths.config.exists());
    Command::new("systemctl")
        .args(["start", unit])
        .status()
        .unwrap();
    assert_eq!(out("systemctl", &["is-active", unit]), "inactive");
}
