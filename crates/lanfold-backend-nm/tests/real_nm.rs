//! The NetworkManager backend against a real NetworkManager. One must be running in
//! a network namespace of its own: `bash tests/e2e/networkmanager.sh` sets that up
//! and runs this with `LANFOLD_TEST_NM=1`. Without the variable it does nothing, so
//! a plain `cargo test` never touches the machine's network.
#![allow(clippy::unwrap_used)]
#![cfg(target_os = "linux")]

use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use lanfold_backend_nm::{NmApplier, SystemNm};
use lanfold_core::apply::Applier;
use serde_json::{Value, json};

fn run(cmd: &str, args: &[&str]) -> String {
    let out = Command::new(cmd).args(args).output().unwrap();
    assert!(
        out.status.success(),
        "{cmd} {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

fn profiles() -> Vec<String> {
    run("nmcli", &["-t", "-f", "NAME", "connection", "show"])
        .lines()
        .map(str::to_owned)
        .collect()
}

fn setting(profile: &str, key: &str) -> String {
    // nmcli escapes the colons of IPv6 addresses
    run("nmcli", &["-g", key, "connection", "show", profile]).replace("\\:", ":")
}

fn addrs(dev: &str) -> String {
    run("ip", &["-br", "addr", "show", "dev", dev])
}

fn lan(addr: &str) -> Value {
    json!({"interfaces": [{
        "name": "veth0", "addresses": [addr, "fd00:77::1/64"], "gateway": "192.168.77.254",
        "dns": ["1.1.1.1", "2606:4700:4700::1111"], "mtu": 1400
    }]})
}

#[tokio::test]
async fn the_backend_drives_a_real_networkmanager() {
    if std::env::var_os("LANFOLD_TEST_NM").is_none() {
        eprintln!("skipped: set LANFOLD_TEST_NM=1 (see tests/e2e/networkmanager.sh)");
        return;
    }
    let nm = NmApplier::with(
        Arc::new(SystemNm::default()),
        "/proc/net/route".into(),
        Duration::from_secs(5),
    );
    // A profile of the user's, on the other end of the pair: it must outlive everything below.
    run(
        "nmcli",
        &[
            "connection",
            "add",
            "type",
            "ethernet",
            "ifname",
            "veth1",
            "con-name",
            "theirs",
            "ipv4.method",
            "disabled",
            "ipv6.method",
            "disabled",
        ],
    );

    // Static addressing, gateway, DNS (v4 and v6) and MTU all arrive as asked.
    nm.apply(&lan("192.168.77.1/24")).await.unwrap();
    let a = addrs("veth0");
    assert!(
        a.contains("192.168.77.1/24") && a.contains("fd00:77::1/64"),
        "{a}"
    );
    assert!(run("ip", &["link", "show", "veth0"]).contains("mtu 1400"));
    assert!(
        run("ip", &["route", "show", "dev", "veth0"]).contains("default via 192.168.77.254"),
        "no default route"
    );
    assert_eq!(setting("Lanfold veth0", "ipv4.dns"), "1.1.1.1");
    assert_eq!(setting("Lanfold veth0", "ipv6.dns"), "2606:4700:4700::1111");
    nm.health().await.unwrap();
    let p = profiles();
    assert!(
        p.contains(&"Lanfold veth0".to_owned()) && p.contains(&"theirs".to_owned()),
        "{p:?}"
    );

    // A change and a restore of the snapshot taken before it.
    let snap = nm.snapshot().await.unwrap();
    nm.apply(&lan("192.168.77.2/24")).await.unwrap();
    let a = addrs("veth0");
    assert!(
        a.contains("192.168.77.2/24") && !a.contains("192.168.77.1/24"),
        "{a}"
    );
    nm.restore(&snap).await.unwrap();
    let a = addrs("veth0");
    assert!(
        a.contains("192.168.77.1/24") && !a.contains("192.168.77.2/24"),
        "{a}"
    );

    // An interface NetworkManager does not have: refused, nothing stored, nothing else undone.
    let e = nm
        .apply(&json!({"interfaces": [{"name": "nolink0", "dhcp": true}]}))
        .await
        .unwrap_err();
    assert!(e.contains("no such interface"), "{e}");
    let p = profiles();
    assert!(
        p.contains(&"Lanfold veth0".to_owned()) && !p.iter().any(|n| n.contains("nolink0")),
        "{p:?}"
    );

    // DHCP replaces the static addresses.
    nm.apply(&json!({"interfaces": [{"name": "veth0", "dhcp": true}]}))
        .await
        .unwrap();
    assert_eq!(setting("Lanfold veth0", "ipv4.method"), "auto");
    assert!(
        !addrs("veth0").contains("192.168.77."),
        "{}",
        addrs("veth0")
    );

    // Taking the interface away removes Lanfold's profile and only that one.
    nm.apply(&json!({"interfaces": []})).await.unwrap();
    let p = profiles();
    assert!(
        !p.contains(&"Lanfold veth0".to_owned()) && p.contains(&"theirs".to_owned()),
        "{p:?}"
    );
}

/// Changes the real machine: gives `LANFOLD_LIVE_IFACE` a Lanfold profile with DHCP,
/// checks it, and takes the profile away again. Only runs when asked for by name.
#[tokio::test]
#[ignore = "changes this machine's network"]
async fn live_dhcp_on_a_real_interface_and_back() {
    let Ok(dev) = std::env::var("LANFOLD_LIVE_IFACE") else {
        return;
    };
    let nm = NmApplier::with(
        Arc::new(SystemNm::default()),
        "/proc/net/route".into(),
        Duration::from_secs(20),
    );
    let before = profiles();
    let _ = nm.snapshot().await.unwrap();
    nm.apply(&json!({"interfaces": [{"name": dev, "dhcp": true, "dns": ["1.1.1.1"]}]}))
        .await
        .unwrap();
    nm.health().await.unwrap();
    let during = profiles();
    eprintln!("profiles before {before:?}\nduring {during:?}");
    assert!(during.contains(&format!("Lanfold {dev}")));
    eprintln!("addr: {}", addrs(&dev));
    nm.apply(&json!({"interfaces": []})).await.unwrap();
    nm.health().await.unwrap();
    assert_eq!(
        profiles(),
        before,
        "the machine is back to its own profiles"
    );
}
