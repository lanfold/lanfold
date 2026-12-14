//! The apply engine against the real `nft`.
//!
//! This changes the machine's nftables ruleset, so it only runs when
//! `LANFOLD_TEST_NFT=1` and must be started inside a disposable network
//! namespace, e.g. `docker run --privileged` (the container's own namespace):
//! never on a development machine's own network.

#![cfg(unix)]

use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use lanfold_backend_nft::NftApplier;
use lanfold_core::apply::{ApplyError, Engine, Tick};
use lanfold_core::audit::MemAudit;
use lanfold_core::store::StateStore;
use lanfold_proto::firewall::{
    Defaults, Family, FirewallConfig, NatAction, NatRule, Policy, PortForward, PortRange, Proto,
    TrafficRule, Zone,
};
use serde_json::{Value, json};

fn nft(args: &[&str], stdin: Option<&str>) -> (bool, String, String) {
    use std::io::Write;
    let mut child = Command::new("nft")
        .args(args)
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("nft is installed");
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        pipe.write_all(text.as_bytes()).expect("write");
    }
    let out = child.wait_with_output().expect("nft runs");
    (
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

fn ours() -> Option<String> {
    let (ok, out, _) = nft(&["list", "table", "inet", "lanfold"], None);
    ok.then_some(out)
}

/// Everything in the ruleset that is not Lanfold's table.
fn others() -> String {
    let (ok, out, err) = nft(&["list", "ruleset"], None);
    assert!(ok, "nft list ruleset: {err}");
    // Drop our table block: it starts at `table inet lanfold {` and ends at the next top-level `}`.
    let mut keep = Vec::new();
    let mut skipping = false;
    for line in out.lines() {
        if line.starts_with("table inet lanfold ") {
            skipping = true;
        }
        if !skipping {
            keep.push(line);
        }
        if skipping && line == "}" {
            skipping = false;
        }
    }
    keep.join("\n")
}

fn config(extra_rule: bool) -> Value {
    let zone = |name: &str, ifs: &[&str], input, fwd: &[&str], masq| Zone {
        id: format!("z-{name}"),
        name: name.into(),
        interfaces: ifs.iter().map(|s| (*s).to_owned()).collect(),
        input,
        output: Policy::Accept,
        forward: Policy::Reject,
        forwardings: fwd.iter().map(|s| (*s).to_owned()).collect(),
        masquerade: masq,
        mss_clamp: masq,
    };
    let rule = |id: &str, name: &str, port: u16, zone: &str| TrafficRule {
        id: id.into(),
        name: name.into(),
        enabled: true,
        action: Policy::Accept,
        family: Family::Any,
        proto: Proto::Tcp,
        src_zone: Some(zone.into()),
        dst_zone: None,
        src: None,
        dst: None,
        dst_ports: vec![PortRange::single(port)],
    };
    let mut rules = vec![rule("r-ssh", "Allow-SSH-LAN", 22, "lan")];
    if extra_rule {
        rules.push(rule("r-web", "Allow-Web-WAN", 443, "wan"));
    }
    serde_json::to_value(FirewallConfig {
        defaults: Defaults {
            syn_flood: true,
            drop_invalid: true,
            input: Policy::Reject,
            output: Policy::Accept,
            forward: Policy::Reject,
        },
        zones: vec![
            zone("lan", &["eth1"], Policy::Accept, &["wan"], false),
            zone("wan", &["eth0"], Policy::Reject, &[], true),
        ],
        rules,
        port_forwards: vec![PortForward {
            id: "p1".into(),
            name: "nas-web".into(),
            enabled: true,
            proto: Proto::Tcp,
            from_zone: "wan".into(),
            ext_ports: PortRange::single(8443),
            to_addr: "10.0.0.20".into(),
            to_port: 443,
        }],
        nat: vec![NatRule {
            id: "n1".into(),
            name: "lan-snat".into(),
            enabled: true,
            out_zone: "wan".into(),
            source: Some("10.0.0.0/24".into()),
            action: NatAction::Masquerade,
        }],
        custom: "add rule inet lanfold input tcp dport 9100 drop\n".into(),
    })
    .expect("json")
}

fn engine(dir: &std::path::Path) -> Engine {
    Engine::new(
        vec![Arc::new(NftApplier::system())],
        StateStore::new(dir),
        Arc::new(MemAudit::default()),
        Duration::from_secs(90),
    )
}

#[tokio::test(flavor = "current_thread")]
async fn engine_drives_real_nftables_and_leaves_other_tables_alone() {
    if std::env::var("LANFOLD_TEST_NFT").as_deref() != Ok("1") {
        eprintln!("skipped: set LANFOLD_TEST_NFT=1 inside a disposable network namespace");
        return;
    }
    // Tables that belong to someone else (what Docker or Tailscale create).
    let (ok, _, err) = nft(
        &["-f", "-"],
        Some(
            "table ip filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy accept;\n\t\ttcp dport 9999 drop\n\t}\n}\ntable inet docker_like {\n\tchain forward {\n\t\ttype filter hook forward priority filter; policy drop;\n\t}\n}\n",
        ),
    );
    assert!(
        ok,
        "cannot create the other tables (is this a privileged container?): {err}"
    );
    let others_before = others();
    assert!(
        others_before.contains("tcp dport 9999 drop"),
        "{others_before}"
    );
    assert!(ours().is_none(), "start from a clean namespace");

    let dir = std::env::temp_dir().join(format!("lanfold-real-nft-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let eng = engine(&dir);
    let t0 = Instant::now();

    // A. first apply creates the table; confirm commits.
    eng.save_pending("test", "firewall", &config(false))
        .expect("save");
    let plan = eng.plan().await.expect("plan");
    assert!(
        plan[0]
            .lines
            .iter()
            .any(|l| l.contains("create inet lanfold")),
        "{plan:?}"
    );
    let h = eng.apply("test", t0).await.expect("first apply");
    let v1 = ours().expect("table exists after apply");
    for needle in [
        "chain input",
        "chain forward",
        "chain prerouting",
        "chain postrouting",
        "chain mss_clamp",
        "\"Allow-SSH-LAN\"",
        "dnat ip to 10.0.0.20:443",
        "tcp dport 9100 drop",
    ] {
        assert!(v1.contains(needle), "{needle:?} missing from\n{v1}");
    }
    assert_eq!(others(), others_before, "other tables untouched by apply");
    assert_eq!(eng.tick(t0 + Duration::from_secs(10)).await, Tick::Waiting);
    eng.confirm("test", &h.id).await.expect("confirm");
    assert_eq!(
        eng.current("firewall").expect("current"),
        Some(config(false))
    );

    // B. a second change, rolled back by hand: the exact earlier ruleset returns.
    eng.save_pending("test", "firewall", &config(true))
        .expect("save");
    let h2 = eng.apply("test", t0).await.expect("second apply");
    let v2 = ours().expect("table");
    assert!(v2.contains("\"Allow-Web-WAN\"") && v2 != v1);
    eng.rollback("test", &h2.id).await.expect("rollback");
    assert_eq!(
        ours().expect("table"),
        v1,
        "rollback restores the previous ruleset exactly"
    );
    assert_eq!(others(), others_before);

    // C. not confirmed in time: rolled back by the timer.
    let h3 = eng
        .apply("test", t0)
        .await
        .expect("third apply (the pending change is still there)");
    assert!(ours().expect("table").contains("\"Allow-Web-WAN\""));
    match eng.tick(t0 + Duration::from_secs(91)).await {
        Tick::RolledBack(why) => assert!(why.contains("not confirmed"), "{why}"),
        other => panic!("{other:?}"),
    }
    assert_eq!(ours().expect("table"), v1);
    assert!(matches!(
        eng.confirm("test", &h3.id).await,
        Err(ApplyError::NotPending)
    ));

    // D. a script nft refuses never changes anything.
    let mut bad = config(true);
    bad["custom"] = json!("add rule inet lanfold input this is not nft syntax\n");
    eng.save_pending("test", "firewall", &bad)
        .expect("passes our validation");
    let err = eng.apply("test", t0).await.expect_err("nft refuses");
    assert!(
        err.to_string().contains("nft rejected the ruleset"),
        "{err}"
    );
    assert_eq!(ours().expect("table"), v1, "the live ruleset is unchanged");
    assert_eq!(others(), others_before);
    eng.discard_pending("test", "firewall").expect("discard");

    // E. crash while waiting: a new engine over the same state rolls back at start-up.
    eng.save_pending("test", "firewall", &config(true))
        .expect("save");
    eng.apply("test", t0).await.expect("apply");
    assert!(ours().expect("table").contains("\"Allow-Web-WAN\""));
    let revived = engine(&dir);
    assert!(revived.recover().await.expect("recover"));
    assert_eq!(ours().expect("table"), v1, "rolled back after the 'crash'");
    eng.discard_pending("test", "firewall").expect("discard");

    // F. rolling back the very first apply removes our table again.
    let (ok, _, err) = nft(&["delete", "table", "inet", "lanfold"], None);
    assert!(ok, "{err}");
    let fresh_dir = dir.join("fresh");
    let fresh = engine(&fresh_dir);
    fresh
        .save_pending("test", "firewall", &config(false))
        .expect("save");
    fresh
        .apply("test", t0)
        .await
        .expect("apply on a machine without our table");
    assert!(ours().is_some());
    assert!(matches!(
        fresh.tick(t0 + Duration::from_secs(91)).await,
        Tick::RolledBack(_)
    ));
    assert!(ours().is_none(), "back to no table at all");
    assert_eq!(others(), others_before, "other tables survived everything");

    // G. a reboot loses the kernel's ruleset; the confirmed configuration comes back by itself.
    let g_dir = dir.join("boot");
    let g = engine(&g_dir);
    g.save_pending("test", "firewall", &config(true))
        .expect("save");
    let gh = g.apply("test", t0).await.expect("apply");
    g.confirm("test", &gh.id).await.expect("confirm");
    let confirmed = ours().expect("table");
    let (ok, _, err) = nft(&["delete", "table", "inet", "lanfold"], None);
    assert!(ok, "{err}"); // the "reboot"
    assert!(ours().is_none());
    let after_boot = engine(&g_dir);
    let reports = after_boot.restore_confirmed().await.expect("restore");
    assert_eq!(reports.len(), 1);
    assert!(reports[0].result.is_ok(), "{reports:?}");
    assert_eq!(
        ours().expect("table is back"),
        confirmed,
        "the same ruleset the user confirmed"
    );
    assert!(
        after_boot.status(t0).is_none(),
        "no confirmation window after a boot restore"
    );
    assert_eq!(
        after_boot.tick(t0 + Duration::from_secs(1000)).await,
        Tick::Idle
    );
    assert_eq!(ours().expect("table"), confirmed, "and no timer removes it");
    assert_eq!(
        others(),
        others_before,
        "other tables untouched by the restore"
    );

    // H. a confirmed state nft refuses today (say the config was edited by hand) leaves no half-loaded table.
    let (ok, _, err) = nft(&["delete", "table", "inet", "lanfold"], None);
    assert!(ok, "{err}");
    let h_dir = dir.join("boot-bad");
    std::fs::create_dir_all(&h_dir).expect("mkdir");
    let mut broken = config(false);
    broken["custom"] = json!("add rule inet lanfold input this is not nft syntax\n");
    StateStore::new(&h_dir)
        .commit("firewall", &broken)
        .expect("commit by hand");
    let reports = engine(&h_dir).restore_confirmed().await.expect("restore");
    let why = reports[0].result.clone().expect_err("refused");
    assert!(why.contains("nft rejected the ruleset"), "{why}");
    assert!(ours().is_none(), "nothing half-loaded");
    assert_eq!(others(), others_before);

    let _ = std::fs::remove_dir_all(&dir);
}
