//! Writes Lanfold's hostapd configs and (re)starts their units.

use std::collections::BTreeMap;
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use lanfold_core::apply::{Applier, BoxFuture};
use lanfold_core::cmd::{Runner, SystemRunner};
use lanfold_proto::wifi::{WifiConfig, describe};
use serde_json::Value;

use crate::render::{MARKER, render};

/// The systemd unit that runs hostapd for `interface` (see `packaging/systemd/`).
pub fn unit_of(interface: &str) -> String {
    format!("lanfold-hostapd@{interface}.service")
}

#[derive(Debug, Clone)]
pub struct Paths {
    /// One `<interface>.conf` per access point. The unit instance starts only if its file exists.
    pub dir: PathBuf,
}

impl Default for Paths {
    fn default() -> Self {
        Self {
            dir: "/etc/lanfold/hostapd".into(),
        }
    }
}

pub struct HostapdApplier {
    paths: Paths,
    runner: Arc<dyn Runner>,
    /// How long a restarted hostapd gets to fail before it counts as running.
    settle: Duration,
}

impl std::fmt::Debug for HostapdApplier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HostapdApplier")
            .field("paths", &self.paths)
            .finish_non_exhaustive()
    }
}

/// The interface -> config text of every file Lanfold wrote in `dir`.
type Files = BTreeMap<String, String>;

impl HostapdApplier {
    pub fn new(paths: Paths) -> Self {
        Self::with(paths, Arc::new(SystemRunner), Duration::from_secs(3))
    }

    pub fn with(paths: Paths, runner: Arc<dyn Runner>, settle: Duration) -> Self {
        Self {
            paths,
            runner,
            settle,
        }
    }

    fn parse(desired: &Value) -> Result<WifiConfig, String> {
        let c: WifiConfig = serde_json::from_value(desired.clone())
            .map_err(|e| format!("not a Wi-Fi configuration: {e}"))?;
        c.validate()?;
        Ok(c)
    }

    /// What Lanfold has written; files without its marker are not ours and are left alone.
    fn files(&self) -> Result<Files, String> {
        let mut out = Files::new();
        let Ok(dir) = std::fs::read_dir(&self.paths.dir) else {
            return Ok(out);
        };
        for e in dir.flatten() {
            let path = e.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let Some(iface) = name.strip_suffix(".conf") else {
                continue;
            };
            let text = std::fs::read_to_string(&path)
                .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
            if text.lines().next() == Some(MARKER) {
                out.insert(iface.to_owned(), text);
            }
        }
        Ok(out)
    }

    fn path(&self, iface: &str) -> PathBuf {
        self.paths.dir.join(format!("{iface}.conf"))
    }

    /// `--no-ask-password`: an agent that may not manage units gets an error, not a prompt.
    async fn systemctl(&self, args: &[&str]) -> Result<(), String> {
        let mut full = vec!["--no-ask-password"];
        full.extend_from_slice(args);
        let out = self.runner.run("systemctl", &full).await?;
        if out.success {
            return Ok(());
        }
        let why = if out.stderr.contains("not found") || out.stderr.contains("not-found") {
            format!(
                "the unit lanfold-hostapd@.service is not installed (see packaging/systemd/): {}",
                out.stderr
            )
        } else {
            out.stderr
        };
        Err(format!("systemctl {}: {why}", args.join(" ")))
    }

    fn write(&self, iface: &str, text: &str) -> Result<(), String> {
        std::fs::create_dir_all(&self.paths.dir)
            .map_err(|e| format!("cannot create {}: {e}", self.paths.dir.display()))?;
        let tmp = self.path(iface).with_extension("conf.new");
        let _ = std::fs::remove_file(&tmp);
        // The file holds a passphrase.
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
        std::io::Write::write_all(&mut f, text.as_bytes())
            .map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
        std::fs::rename(&tmp, self.path(iface))
            .map_err(|e| format!("cannot replace {}: {e}", self.path(iface).display()))
    }

    /// Makes the directory and the units match `want`: new and changed ones are written and
    /// restarted, unchanged ones are left running, the rest are stopped and removed.
    async fn sync(&self, want: &Files) -> Result<(), String> {
        let have = self.files()?;
        for iface in have.keys().filter(|i| !want.contains_key(*i)) {
            match self.systemctl(&["stop", &unit_of(iface)]).await {
                Err(e) if !e.contains("is not installed") => return Err(e),
                _ => {}
            }
            let _ = self.systemctl(&["disable", &unit_of(iface)]).await;
            std::fs::remove_file(self.path(iface))
                .map_err(|e| format!("cannot remove {}: {e}", self.path(iface).display()))?;
        }
        for (iface, text) in want {
            let changed = have.get(iface) != Some(text);
            if changed {
                self.write(iface, text)?;
            }
            let unit = unit_of(iface);
            self.systemctl(&["enable", &unit]).await?;
            self.systemctl(&[if changed { "restart" } else { "start" }, &unit])
                .await?;
        }
        Ok(())
    }
}

fn secret_of(ap: &Value) -> Option<&str> {
    ap.get("passphrase")?.as_str().filter(|p| !p.is_empty())
}

impl Applier for HostapdApplier {
    fn category(&self) -> &'static str {
        "wifi"
    }

    fn backend(&self) -> &'static str {
        "hostapd"
    }

    fn validate(&self, desired: &Value) -> Result<(), String> {
        Self::parse(desired).map(|_| ())
    }

    fn redact(&self, desired: &mut Value) {
        for ap in desired
            .get_mut("aps")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            if let Some(o) = ap.as_object_mut()
                && o.remove("passphrase").is_some()
            {
                o.insert("passphrase_set".into(), true.into());
            }
        }
    }

    fn keep_secrets(&self, desired: &mut Value, previous: &Value) {
        let old: Vec<(&str, &str)> = previous
            .get("aps")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|a| Some((a.get("interface")?.as_str()?, secret_of(a)?)))
            .collect();
        for ap in desired
            .get_mut("aps")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            let Some(o) = ap.as_object_mut() else {
                continue;
            };
            o.remove("passphrase_set");
            if o.get("security").and_then(Value::as_str) == Some("open") {
                o.remove("passphrase");
                continue;
            }
            if secret_of(&Value::Object(o.clone())).is_some() {
                continue;
            }
            let iface = o.get("interface").and_then(Value::as_str).unwrap_or("");
            if let Some((_, p)) = old.iter().find(|(i, _)| *i == iface) {
                o.insert("passphrase".into(), (*p).into());
            } else {
                o.remove("passphrase");
            }
        }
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
                None => WifiConfig::default(),
            };
            Ok(describe(&have, &want))
        })
    }

    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>> {
        Box::pin(async move { serde_json::to_string(&self.files()?).map_err(|e| e.to_string()) })
    }

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let config = Self::parse(desired)?;
            let want: Files = config
                .aps
                .iter()
                .map(|ap| (ap.interface.clone(), render(ap)))
                .collect();
            self.sync(&want).await
        })
    }

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let want: Files = if snapshot.is_empty() {
                Files::new()
            } else {
                serde_json::from_str(snapshot).map_err(|e| format!("bad snapshot: {e}"))?
            };
            self.sync(&want).await
        })
    }

    /// Every access point's unit must be running a moment after it started, and its
    /// interface must really be in AP mode (hostapd that cannot take the interface exits).
    fn health(&self) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(async move {
            let files = self.files()?;
            if files.is_empty() {
                return Ok(());
            }
            tokio::time::sleep(self.settle).await;
            for iface in files.keys() {
                let unit = unit_of(iface);
                let active = self
                    .runner
                    .run("systemctl", &["--no-ask-password", "is-active", &unit])
                    .await?;
                if !active.success {
                    return Err(format!("{unit} is not running; see `journalctl -u {unit}`"));
                }
                let info = self.runner.run("iw", &["dev", iface, "info"]).await?;
                if !info.stdout.lines().any(|l| l.trim() == "type AP") {
                    return Err(format!(
                        "{iface} is not in access point mode; see `journalctl -u {unit}`"
                    ));
                }
            }
            Ok(())
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::sync::Mutex;

    use lanfold_core::cmd::CmdOutput;
    use serde_json::json;

    use super::*;

    #[derive(Default)]
    struct Scripted {
        calls: Mutex<Vec<String>>,
        fail: Mutex<Option<(&'static str, &'static str)>>,
        iw: Mutex<String>,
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
                        stdout: if program == "iw" {
                            self.iw.lock().unwrap().clone()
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
        applier: HostapdApplier,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn rig() -> Rig {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "lf-hostapd-{}-{}",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let runner = Arc::new(Scripted::default());
        *runner.iw.lock().unwrap() = "Interface wlan0\n\ttype AP\n".to_owned();
        let applier = HostapdApplier::with(
            Paths {
                dir: dir.join("hostapd"),
            },
            runner.clone(),
            Duration::ZERO,
        );
        Rig {
            dir,
            runner,
            applier,
        }
    }

    impl Rig {
        fn calls(&self) -> Vec<String> {
            std::mem::take(&mut *self.runner.calls.lock().unwrap())
        }
    }

    fn ap(iface: &str, ssid: &str) -> Value {
        json!({"interface": iface, "ssid": ssid, "passphrase": "correct horse",
               "band": "2g", "channel": 6, "country": "TH"})
    }

    fn cfg(aps: &[Value]) -> Value {
        json!({ "aps": aps })
    }

    #[tokio::test]
    async fn apply_writes_a_private_config_enables_and_restarts() {
        let r = rig();
        r.applier.apply(&cfg(&[ap("wlan0", "home")])).await.unwrap();
        assert_eq!(
            r.calls(),
            [
                "systemctl --no-ask-password enable lanfold-hostapd@wlan0.service",
                "systemctl --no-ask-password restart lanfold-hostapd@wlan0.service"
            ]
        );
        let path = r.dir.join("hostapd/wlan0.conf");
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.starts_with(MARKER) && text.contains("ssid2=686f6d65"));
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[tokio::test]
    async fn an_unchanged_access_point_is_not_restarted_and_a_removed_one_is_stopped() {
        let r = rig();
        r.applier
            .apply(&cfg(&[ap("wlan0", "home"), ap("wlan1", "guest")]))
            .await
            .unwrap();
        r.calls();
        r.applier.apply(&cfg(&[ap("wlan0", "home")])).await.unwrap();
        let calls = r.calls();
        assert_eq!(
            calls,
            [
                "systemctl --no-ask-password stop lanfold-hostapd@wlan1.service",
                "systemctl --no-ask-password disable lanfold-hostapd@wlan1.service",
                "systemctl --no-ask-password enable lanfold-hostapd@wlan0.service",
                "systemctl --no-ask-password start lanfold-hostapd@wlan0.service"
            ]
        );
        assert!(!r.dir.join("hostapd/wlan1.conf").exists());
    }

    #[tokio::test]
    async fn snapshot_and_restore_round_trip_including_no_access_points() {
        let r = rig();
        let empty = r.applier.snapshot().await.unwrap();
        r.applier.apply(&cfg(&[ap("wlan0", "home")])).await.unwrap();
        let one = r.applier.snapshot().await.unwrap();
        r.applier
            .apply(&cfg(&[ap("wlan0", "other")]))
            .await
            .unwrap();
        r.applier.restore(&one).await.unwrap();
        assert!(
            std::fs::read_to_string(r.dir.join("hostapd/wlan0.conf"))
                .unwrap()
                .contains("ssid2=686f6d65")
        );
        r.applier.restore(&empty).await.unwrap();
        assert!(!r.dir.join("hostapd/wlan0.conf").exists());
        r.applier.restore("").await.unwrap();
    }

    #[tokio::test]
    async fn a_missing_unit_says_how_to_fix_it() {
        let r = rig();
        *r.runner.fail.lock().unwrap() =
            Some(("systemctl", "Unit lanfold-hostapd@wlan0.service not found."));
        let e = r
            .applier
            .apply(&cfg(&[ap("wlan0", "home")]))
            .await
            .unwrap_err();
        assert!(
            e.contains("is not installed (see packaging/systemd/)"),
            "{e}"
        );
    }

    #[tokio::test]
    async fn health_needs_a_running_unit_in_ap_mode() {
        let r = rig();
        r.applier.health().await.unwrap(); // nothing configured
        r.applier.apply(&cfg(&[ap("wlan0", "home")])).await.unwrap();
        r.applier.health().await.unwrap();
        *r.runner.iw.lock().unwrap() = "Interface wlan0\n\ttype managed\n".to_owned();
        assert!(
            r.applier
                .health()
                .await
                .unwrap_err()
                .contains("not in access point mode")
        );
        *r.runner.fail.lock().unwrap() = Some(("systemctl --no-ask-password is-active", ""));
        assert!(
            r.applier
                .health()
                .await
                .unwrap_err()
                .contains("is not running")
        );
    }

    #[tokio::test]
    async fn invalid_input_is_refused_before_anything_runs() {
        let r = rig();
        let mut bad = ap("wlan0", "home");
        bad["passphrase"] = json!("short");
        assert!(r.applier.apply(&cfg(&[bad])).await.is_err());
        assert!(r.calls().is_empty() && !r.dir.join("hostapd").exists());
    }

    #[test]
    fn secrets_are_redacted_for_viewing_and_kept_when_a_save_leaves_them_out() {
        let r = rig();
        let a = &r.applier;
        let mut shown = cfg(&[ap("wlan0", "home")]);
        a.redact(&mut shown);
        assert!(
            shown["aps"][0].get("passphrase").is_none()
                && shown["aps"][0]["passphrase_set"] == true
        );
        assert!(!shown.to_string().contains("horse"));

        // The UI sends back what it was shown (plus edits): the stored passphrase stays.
        let previous = cfg(&[ap("wlan0", "home")]);
        let mut edited = shown.clone();
        edited["aps"][0]["ssid"] = json!("renamed");
        a.keep_secrets(&mut edited, &previous);
        assert_eq!(edited["aps"][0]["passphrase"], "correct horse");
        assert!(edited["aps"][0].get("passphrase_set").is_none());
        a.validate(&edited).unwrap();

        // A new passphrase replaces it; an empty one means "keep"; a new interface has none to keep.
        let mut changed = shown.clone();
        changed["aps"][0]["passphrase"] = json!("brand new pass");
        a.keep_secrets(&mut changed, &previous);
        assert_eq!(changed["aps"][0]["passphrase"], "brand new pass");
        let mut blank = shown.clone();
        blank["aps"][0]["passphrase"] = json!("");
        a.keep_secrets(&mut blank, &previous);
        assert_eq!(blank["aps"][0]["passphrase"], "correct horse");
        let mut fresh = shown;
        fresh["aps"][0]["interface"] = json!("wlan9");
        a.keep_secrets(&mut fresh, &previous);
        assert!(
            a.validate(&fresh).is_err(),
            "no passphrase to keep, none given"
        );

        // Switching to an open network drops it.
        let mut open = cfg(&[ap("wlan0", "home")]);
        open["aps"][0]["security"] = json!("open");
        a.keep_secrets(&mut open, &previous);
        a.validate(&open).unwrap();
    }
}
