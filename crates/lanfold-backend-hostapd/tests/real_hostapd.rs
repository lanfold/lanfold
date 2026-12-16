//! The hostapd backend against a real hostapd on a virtual Wi-Fi radio (`mac80211_hwsim`),
//! seen by a second virtual radio. `sudo bash tests/e2e/hostapd.sh` loads the module, moves
//! two radios into a private network namespace and runs this with `LF_AP_IFACE` and
//! `LF_CLIENT_IFACE` set; without them nothing happens, so a plain `cargo test` never
//! touches a radio.
//!
//! There is no systemd in that namespace, so `systemctl` is played here: `restart` starts
//! hostapd as a child, `stop` kills it, `is-active` asks whether it lives.
#![allow(clippy::unwrap_used)]
#![cfg(target_os = "linux")]

use std::collections::BTreeMap;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use lanfold_backend_hostapd::{CmdOutput, HostapdApplier, Paths, Runner, SystemRunner};
use lanfold_core::apply::{Applier, BoxFuture};
use serde_json::json;

struct FakeSystemd {
    dir: std::path::PathBuf,
    children: Mutex<BTreeMap<String, Child>>,
}

impl FakeSystemd {
    fn stop_all(&self) {
        for (_, mut c) in std::mem::take(&mut *self.children.lock().unwrap()) {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

/// `lanfold-hostapd@wlan0.service` -> `wlan0`
fn iface_of(unit: &str) -> String {
    unit.trim_start_matches("lanfold-hostapd@")
        .trim_end_matches(".service")
        .to_owned()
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
                return SystemRunner.run(program, args).await; // the real `iw`
            }
            match args {
                [_, "restart", unit] | [_, "start", unit] => {
                    let iface = iface_of(unit);
                    let mut kids = self.children.lock().unwrap();
                    let alive = kids
                        .get_mut(&iface)
                        .is_some_and(|c| c.try_wait().ok().flatten().is_none());
                    if args[1] == "start" && alive {
                        return ok(true);
                    }
                    if let Some(mut c) = kids.remove(&iface) {
                        let _ = c.kill();
                        let _ = c.wait();
                    }
                    let c = Command::new("hostapd")
                        .arg(self.dir.join(format!("{iface}.conf")))
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn()
                        .unwrap();
                    kids.insert(iface, c);
                    ok(true)
                }
                [_, "stop", unit] => {
                    if let Some(mut c) = self.children.lock().unwrap().remove(&iface_of(unit)) {
                        let _ = c.kill();
                        let _ = c.wait();
                    }
                    ok(true)
                }
                [_, "is-active", unit] => {
                    let mut kids = self.children.lock().unwrap();
                    let alive = kids
                        .get_mut(&iface_of(unit))
                        .is_some_and(|c| c.try_wait().ok().flatten().is_none());
                    ok(alive)
                }
                _ => ok(true), // enable, disable
            }
        })
    }
}

fn out(cmd: &str, args: &[&str]) -> String {
    let o = Command::new(cmd).args(args).output().unwrap();
    String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr)
}

/// Whether a scan from `client` finds `ssid`. A virtual radio needs a moment to beacon.
fn sees(client: &str, ssid: &str) -> bool {
    for _ in 0..10 {
        let scan = out("iw", &["dev", client, "scan"]);
        if scan.lines().any(|l| l.trim() == format!("SSID: {ssid}")) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    false
}

#[tokio::test]
async fn hostapd_beacons_the_rendered_config_and_stops_when_removed() {
    let (Some(ap), Some(client)) = (
        std::env::var_os("LF_AP_IFACE"),
        std::env::var_os("LF_CLIENT_IFACE"),
    ) else {
        eprintln!("skipped: set LF_AP_IFACE and LF_CLIENT_IFACE (see tests/e2e/hostapd.sh)");
        return;
    };
    let (ap, client) = (
        ap.to_string_lossy().into_owned(),
        client.to_string_lossy().into_owned(),
    );
    let dir = std::env::temp_dir().join(format!("lf-real-hostapd-{}", std::process::id()));
    let systemd = Arc::new(FakeSystemd {
        dir: dir.join("hostapd"),
        children: Mutex::new(BTreeMap::new()),
    });
    let applier = HostapdApplier::with(
        Paths {
            dir: dir.join("hostapd"),
        },
        systemd.clone(),
        Duration::from_secs(2),
    );

    let cfg = json!({"aps": [{"interface": ap, "ssid": "lanfold-test", "passphrase": "correct horse battery",
                              "band": "2g", "channel": 6, "country": "TH"}]});
    let before = applier.snapshot().await.unwrap();
    applier.apply(&cfg).await.unwrap();
    applier.health().await.unwrap();
    assert!(out("iw", &["dev", &ap, "info"]).contains("type AP"));
    assert!(
        sees(&client, "lanfold-test"),
        "the client radio does not see the access point"
    );

    // A change restarts hostapd with the new config; restoring the snapshot brings the first back.
    let snapshot = applier.snapshot().await.unwrap();
    let renamed = json!({"aps": [{"interface": ap, "ssid": "lanfold-renamed", "passphrase": "correct horse battery",
                                  "band": "2g", "channel": 11, "country": "TH", "hidden": false}]});
    applier.apply(&renamed).await.unwrap();
    applier.health().await.unwrap();
    assert!(sees(&client, "lanfold-renamed"));
    applier.restore(&snapshot).await.unwrap();
    applier.health().await.unwrap();
    assert!(sees(&client, "lanfold-test"));

    // Nothing left to serve: hostapd stops and the interface leaves AP mode.
    applier.restore(&before).await.unwrap();
    assert!(!dir.join("hostapd").join(format!("{ap}.conf")).exists());
    std::thread::sleep(Duration::from_secs(1));
    assert!(!out("iw", &["dev", &ap, "info"]).contains("type AP"));
    systemd.stop_all();
    let _ = std::fs::remove_dir_all(&dir);
}
