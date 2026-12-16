//! Keeps NetworkManager's Lanfold profiles equal to the desired network state.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use lanfold_core::apply::{Applier, BoxFuture};
use lanfold_core::health::NetworkHealth;
use lanfold_proto::network::{InterfaceConfig, NetworkConfig, describe};
use serde_json::Value;

use crate::bus::{DEVICE_ETHERNET, DEVICE_VETH, NmBus, STATE_ACTIVATED, STATE_FAILED};
use crate::settings::{CONFIG_KEY, MARKER_KEY, render};

/// Interface name → the configuration its Lanfold profile was made from.
type Owned = BTreeMap<String, InterfaceConfig>;

/// One of Lanfold's profiles as found in NetworkManager. `config` is `None` when
/// the stored configuration no longer parses: the profile is still ours, and is
/// rewritten or removed like any other.
struct Found {
    path: String,
    config: Option<InterfaceConfig>,
}

pub struct NmApplier {
    bus: Arc<dyn NmBus>,
    health: NetworkHealth,
    /// How long an activation may take before `apply` stops waiting for it.
    settle: Duration,
}

impl std::fmt::Debug for NmApplier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NmApplier").finish_non_exhaustive()
    }
}

impl NmApplier {
    /// Talks to NetworkManager on the system bus.
    #[cfg(target_os = "linux")]
    pub fn system() -> Self {
        let settle = Duration::from_secs(15);
        Self::build(
            Arc::new(crate::dbus::SystemNm::default()),
            NetworkHealth::system(settle),
            settle,
        )
    }

    /// For tests: a scripted bus, and only the default route is checked, in a
    /// route table the test provides.
    pub fn with(bus: Arc<dyn NmBus>, route_table: std::path::PathBuf, settle: Duration) -> Self {
        Self::build(bus, NetworkHealth::route_only(route_table, settle), settle)
    }

    fn build(bus: Arc<dyn NmBus>, health: NetworkHealth, settle: Duration) -> Self {
        Self {
            bus,
            health,
            settle,
        }
    }

    fn parse(desired: &Value) -> Result<NetworkConfig, String> {
        let config: NetworkConfig = serde_json::from_value(desired.clone())
            .map_err(|e| format!("not a network configuration: {e}"))?;
        config.validate()?;
        if let Some(i) = config.interfaces.iter().find(|i| i.dhcp_server.is_some()) {
            return Err(format!(
                "interface {}: the NetworkManager backend cannot run a DHCP server on an interface",
                i.name
            ));
        }
        Ok(config)
    }

    /// Lanfold's profiles, by interface. A second profile of ours for the same
    /// interface (a copy made by hand) is returned in `extra` to be removed.
    async fn read_ours(&self) -> Result<(BTreeMap<String, Found>, Vec<String>), String> {
        let mut ours = BTreeMap::new();
        let mut extra = Vec::new();
        for p in self.bus.profiles().await? {
            if p.data.get(MARKER_KEY).map(String::as_str) != Some("1") {
                continue;
            }
            let Some(interface) = p.interface else {
                extra.push(p.path);
                continue;
            };
            if ours.contains_key(&interface) {
                extra.push(p.path);
                continue;
            }
            let config = p
                .data
                .get(CONFIG_KEY)
                .and_then(|j| serde_json::from_str::<InterfaceConfig>(j).ok())
                .filter(|c| c.name == interface);
            ours.insert(
                interface,
                Found {
                    path: p.path,
                    config,
                },
            );
        }
        Ok((ours, extra))
    }

    /// Waits for an activation to settle. Failing is an error; still busy when the
    /// time is up is not (DHCP may take a while; `health` decides).
    async fn settled(&self, device: &str) -> Result<(), String> {
        let step = Duration::from_millis(250);
        let mut waited = Duration::ZERO;
        loop {
            match self.bus.device_state(device).await? {
                STATE_ACTIVATED => return Ok(()),
                STATE_FAILED => return Err("NetworkManager could not activate it".to_owned()),
                _ if waited >= self.settle => return Ok(()),
                _ => {}
            }
            tokio::time::sleep(step).await;
            waited += step;
        }
    }

    /// After a profile is deleted the device drops its connection and comes back up on
    /// the user's own profile. Without this the health check, run right after, would
    /// still see the old connection's routes. Waits for the drop (a moment at most),
    /// then for the device to settle.
    async fn reconnecting(&self, device: &str) -> Result<(), String> {
        let step = Duration::from_millis(100);
        let mut waited = Duration::ZERO;
        let grace = self.settle.min(Duration::from_secs(2));
        while waited < grace && self.bus.device_state(device).await? == STATE_ACTIVATED {
            tokio::time::sleep(step).await;
            waited += step;
        }
        self.settled(device).await
    }

    /// Makes NetworkManager hold exactly `want` among Lanfold's profiles and activates
    /// the ones that changed. Profiles without the marker are never touched.
    /// `strict` (apply): a missing interface or a failed activation stops the apply.
    /// Not strict (restore): every profile is put back, then the first error is reported.
    async fn sync(&self, want: &Owned, strict: bool) -> Result<(), String> {
        let (have, extra) = self.read_ours().await?;
        let mut first_error: Option<String> = None;
        let mut fail = |e: String| -> Result<(), String> {
            if strict {
                return Err(e);
            }
            first_error.get_or_insert(e);
            Ok(())
        };

        for (name, config) in want {
            let device = self.bus.device(name).await?;
            if let Some(d) = &device
                && d.kind != DEVICE_ETHERNET
                && d.kind != DEVICE_VETH
            {
                fail(format!(
                    "{name}: the NetworkManager backend configures wired interfaces only"
                ))?;
                continue;
            }
            if device.is_none() && strict {
                return Err(format!("{name}: NetworkManager has no such interface"));
            }
            let json = serde_json::to_string(config).map_err(|e| e.to_string())?;
            let settings = render(config, &json);
            let path = match have.get(name) {
                Some(f) if f.config.as_ref() == Some(config) => continue,
                Some(f) => {
                    self.bus
                        .update(&f.path, &settings)
                        .await
                        .map_err(|e| format!("{name}: cannot update its profile: {e}"))?;
                    f.path.clone()
                }
                None => self
                    .bus
                    .add(&settings)
                    .await
                    .map_err(|e| format!("{name}: cannot add its profile: {e}"))?,
            };
            let Some(device) = device else {
                continue; // Stored; it applies when the interface appears.
            };
            let activated = match self.bus.activate(&path, &device.path).await {
                Ok(()) => self.settled(&device.path).await,
                Err(e) => Err(e),
            };
            if let Err(e) = activated {
                fail(format!("{name}: {e}"))?;
            }
        }

        for (name, f) in have.iter().filter(|(n, _)| !want.contains_key(*n)) {
            // NetworkManager deactivates the device and goes back to the user's own profile.
            if let Err(e) = self.bus.delete(&f.path).await {
                fail(format!("cannot delete the profile {}: {e}", f.path))?;
                continue;
            }
            // Only a wait: whether the device came back is for the health check to say.
            if let Ok(Some(d)) = self.bus.device(name).await {
                let _ = self.reconnecting(&d.path).await;
            }
        }
        for path in &extra {
            if let Err(e) = self.bus.delete(path).await {
                fail(format!("cannot delete the profile {path}: {e}"))?;
            }
        }
        first_error.map_or(Ok(()), Err)
    }
}

fn owned(config: NetworkConfig) -> Owned {
    config
        .interfaces
        .into_iter()
        .map(|i| (i.name.clone(), i))
        .collect()
}

impl Applier for NmApplier {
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
            // The current state was valid for whichever backend applied it.
            let have = match current {
                Some(c) => serde_json::from_value(c.clone())
                    .map_err(|e| format!("not a network configuration: {e}"))?,
                None => NetworkConfig::default(),
            };
            Ok(describe(&have, &want))
        })
    }

    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>> {
        Box::pin(async move {
            let (have, _) = self.read_ours().await?;
            let configs: Owned = have
                .into_iter()
                .filter_map(|(n, f)| f.config.map(|c| (n, c)))
                .collect();
            serde_json::to_string(&configs).map_err(|e| e.to_string())
        })
    }

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let want = owned(Self::parse(desired)?);
            self.health.remember().await;
            self.sync(&want, true).await
        })
    }

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let want: Owned = serde_json::from_str(snapshot)
                .map_err(|e| format!("the saved network profiles do not load: {e}"))?;
            self.sync(&want, false).await
        })
    }

    fn health(&self) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(self.health.wait())
    }

    fn backend(&self) -> &'static str {
        "NetworkManager"
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;
    use crate::bus::{Device, Profile};
    use crate::settings::{NmValue, Settings, uuid_for};

    /// NetworkManager in memory: profiles by path, devices by name.
    #[derive(Default)]
    struct FakeNm {
        profiles: Mutex<BTreeMap<String, Profile>>,
        devices: Mutex<BTreeMap<String, Device>>,
        state: Mutex<u32>,
        fail_activate: Mutex<bool>,
        calls: Mutex<Vec<String>>,
        next: AtomicU32,
    }

    fn data_of(s: &Settings) -> BTreeMap<String, String> {
        crate::settings::data_of(str_of(s, "connection", "stable-id").as_deref())
    }

    fn str_of(s: &Settings, section: &str, key: &str) -> Option<String> {
        match s.get(section)?.get(key)? {
            NmValue::Str(v) => Some(v.clone()),
            _ => None,
        }
    }

    impl FakeNm {
        fn with_devices(names: &[(&str, u32)]) -> Arc<Self> {
            let nm = Self::default();
            *nm.state.lock().unwrap() = STATE_ACTIVATED;
            for (i, (n, kind)) in names.iter().enumerate() {
                nm.devices.lock().unwrap().insert(
                    (*n).to_owned(),
                    Device {
                        path: format!("/dev/{i}"),
                        kind: *kind,
                    },
                );
            }
            Arc::new(nm)
        }

        fn log(&self, s: String) {
            self.calls.lock().unwrap().push(s);
        }

        fn take(&self) -> Vec<String> {
            std::mem::take(&mut *self.calls.lock().unwrap())
        }

        /// A profile made outside Lanfold.
        fn users_profile(&self, interface: &str) {
            self.profiles.lock().unwrap().insert(
                "/user/1".into(),
                Profile {
                    path: "/user/1".into(),
                    uuid: "user-uuid".into(),
                    interface: Some(interface.into()),
                    data: BTreeMap::new(),
                },
            );
        }

        fn ours(&self) -> BTreeMap<String, String> {
            self.profiles
                .lock()
                .unwrap()
                .values()
                .filter(|p| p.data.contains_key(MARKER_KEY))
                .map(|p| {
                    (
                        p.interface.clone().unwrap_or_default(),
                        p.data[CONFIG_KEY].clone(),
                    )
                })
                .collect()
        }
    }

    impl NmBus for FakeNm {
        fn profiles(&self) -> BoxFuture<'_, Result<Vec<Profile>, String>> {
            Box::pin(async move { Ok(self.profiles.lock().unwrap().values().cloned().collect()) })
        }

        fn add<'a>(&'a self, s: &'a Settings) -> BoxFuture<'a, Result<String, String>> {
            Box::pin(async move {
                let path = format!("/s/{}", self.next.fetch_add(1, Ordering::Relaxed));
                let iface = str_of(s, "connection", "interface-name");
                self.log(format!("add {}", iface.clone().unwrap_or_default()));
                self.profiles.lock().unwrap().insert(
                    path.clone(),
                    Profile {
                        path: path.clone(),
                        uuid: str_of(s, "connection", "uuid").unwrap_or_default(),
                        interface: iface,
                        data: data_of(s),
                    },
                );
                Ok(path)
            })
        }

        fn update<'a>(
            &'a self,
            path: &'a str,
            s: &'a Settings,
        ) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                self.log(format!("update {path}"));
                let mut p = self.profiles.lock().unwrap();
                let entry = p.get_mut(path).ok_or("no such profile")?;
                entry.data = data_of(s);
                entry.interface = str_of(s, "connection", "interface-name");
                Ok(())
            })
        }

        fn delete<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                self.log(format!("delete {path}"));
                self.profiles
                    .lock()
                    .unwrap()
                    .remove(path)
                    .map(|_| ())
                    .ok_or_else(|| "no such profile".to_owned())
            })
        }

        fn device<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<Option<Device>, String>> {
            Box::pin(async move { Ok(self.devices.lock().unwrap().get(name).cloned()) })
        }

        fn activate<'a>(&'a self, p: &'a str, d: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                self.log(format!("activate {p} on {d}"));
                if *self.fail_activate.lock().unwrap() {
                    Err("Connection activation failed".into())
                } else {
                    Ok(())
                }
            })
        }

        fn device_state<'a>(&'a self, _d: &'a str) -> BoxFuture<'a, Result<u32, String>> {
            Box::pin(async move { Ok(*self.state.lock().unwrap()) })
        }
    }

    const WITH_DEFAULT: &str = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT\n\
        eth0\t00000000\t0102A8C0\t0003\t0\t0\t0\t00000000\t0\t0\t0\n";

    struct Rig {
        nm: Arc<FakeNm>,
        applier: NmApplier,
        dir: std::path::PathBuf,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn rig(devices: &[(&str, u32)]) -> Rig {
        static N: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "lf-nm-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let route = dir.join("route");
        std::fs::write(&route, WITH_DEFAULT).unwrap();
        let nm = FakeNm::with_devices(devices);
        let applier = NmApplier::with(nm.clone(), route, Duration::ZERO);
        Rig { nm, applier, dir }
    }

    fn cfg(v: Value) -> Value {
        serde_json::json!({ "interfaces": v })
    }

    fn lan(addr: &str) -> Value {
        serde_json::json!({ "name": "eth1", "addresses": [addr] })
    }

    #[tokio::test]
    async fn apply_adds_profiles_activates_them_and_leaves_the_users_alone() {
        let r = rig(&[("eth1", DEVICE_ETHERNET), ("wan0", DEVICE_ETHERNET)]);
        r.nm.users_profile("eth1");
        let a = cfg(serde_json::json!([lan("192.168.1.1/24"), {"name": "wan0", "dhcp": true}]));
        r.applier.apply(&a).await.unwrap();
        assert_eq!(
            r.nm.take(),
            [
                "add eth1",
                "activate /s/0 on /dev/0",
                "add wan0",
                "activate /s/1 on /dev/1"
            ]
        );
        assert!(r.nm.profiles.lock().unwrap().contains_key("/user/1"));
        let p = r.nm.profiles.lock().unwrap()["/s/0"].clone();
        assert_eq!(p.uuid, uuid_for("eth1"));

        // Same again: nothing to do. Change one: only that one is updated and re-activated.
        r.applier.apply(&a).await.unwrap();
        assert!(r.nm.take().is_empty());
        let b = cfg(serde_json::json!([lan("192.168.1.2/24"), {"name": "wan0", "dhcp": true}]));
        r.applier.apply(&b).await.unwrap();
        assert_eq!(r.nm.take(), ["update /s/0", "activate /s/0 on /dev/0"]);
    }

    #[tokio::test]
    async fn removing_an_interface_deletes_only_lanfold_profiles() {
        let r = rig(&[("eth1", DEVICE_ETHERNET)]);
        r.nm.users_profile("eth1");
        r.applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.1/24")])))
            .await
            .unwrap();
        r.nm.take();
        r.applier.apply(&cfg(serde_json::json!([]))).await.unwrap();
        assert_eq!(r.nm.take(), ["delete /s/0"]);
        let left: Vec<String> = r.nm.profiles.lock().unwrap().keys().cloned().collect();
        assert_eq!(left, ["/user/1"]);
    }

    #[tokio::test]
    async fn a_hand_made_copy_of_a_lanfold_profile_is_cleaned_up() {
        let r = rig(&[("eth1", DEVICE_ETHERNET)]);
        let a = cfg(serde_json::json!([lan("10.0.0.1/24")]));
        r.applier.apply(&a).await.unwrap();
        let copy = Profile {
            path: "/copy".into(),
            ..r.nm.profiles.lock().unwrap()["/s/0"].clone()
        };
        r.nm.profiles.lock().unwrap().insert("/copy".into(), copy);
        r.nm.take();
        r.applier.apply(&a).await.unwrap();
        assert_eq!(
            r.nm.take(),
            ["delete /s/0"],
            "one profile per interface remains"
        );
        assert_eq!(r.nm.ours().len(), 1);
    }

    #[tokio::test]
    async fn a_profile_whose_stored_config_is_unreadable_is_rewritten() {
        let r = rig(&[("eth1", DEVICE_ETHERNET)]);
        let a = cfg(serde_json::json!([lan("10.0.0.1/24")]));
        r.applier.apply(&a).await.unwrap();
        r.nm.profiles
            .lock()
            .unwrap()
            .get_mut("/s/0")
            .unwrap()
            .data
            .insert(CONFIG_KEY.into(), "garbage".into());
        r.nm.take();
        r.applier.apply(&a).await.unwrap();
        assert_eq!(r.nm.take(), ["update /s/0", "activate /s/0 on /dev/0"]);
    }

    #[tokio::test]
    async fn restore_puts_back_exactly_the_snapshot() {
        let r = rig(&[("eth1", DEVICE_ETHERNET), ("eth2", DEVICE_ETHERNET)]);
        r.applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.1/24")])))
            .await
            .unwrap();
        let snap = r.applier.snapshot().await.unwrap();
        let before = r.nm.ours();

        r.applier
            .apply(&cfg(serde_json::json!([{"name": "eth2", "dhcp": true}])))
            .await
            .unwrap();
        r.nm.take();
        r.applier.restore(&snap).await.unwrap();
        assert_eq!(r.nm.ours(), before);
        assert!(r.applier.restore("not json").await.is_err());
    }

    #[tokio::test]
    async fn apply_needs_the_interface_but_restore_stores_the_profile_anyway() {
        let r = rig(&[]);
        let a = cfg(serde_json::json!([lan("10.0.0.1/24")]));
        let e = r.applier.apply(&a).await.unwrap_err();
        assert!(e.contains("no such interface"), "{e}");
        assert!(r.nm.take().is_empty(), "nothing was stored");

        r.applier
            .restore(r#"{"eth1": {"name": "eth1", "addresses": ["10.0.0.1/24"]}}"#)
            .await
            .unwrap();
        assert_eq!(r.nm.take(), ["add eth1"], "stored, not activated");
    }

    #[tokio::test]
    async fn activation_failures_stop_an_apply_and_are_reported_after_a_restore() {
        let r = rig(&[("eth1", DEVICE_ETHERNET)]);
        *r.nm.fail_activate.lock().unwrap() = true;
        let e = r
            .applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.1/24")])))
            .await
            .unwrap_err();
        assert!(e.contains("eth1: Connection activation failed"), "{e}");

        *r.nm.fail_activate.lock().unwrap() = false;
        *r.nm.state.lock().unwrap() = STATE_FAILED;
        let e = r
            .applier
            .apply(&cfg(serde_json::json!([lan("10.0.0.2/24")])))
            .await
            .unwrap_err();
        assert!(e.contains("could not activate"), "{e}");

        // A restore still puts everything back before reporting.
        r.nm.take();
        let e = r.applier.restore("{}").await;
        assert_eq!(e, Ok(()));
        assert_eq!(r.nm.take(), ["delete /s/0"]);
    }

    #[tokio::test]
    async fn only_wired_interfaces_are_configured() {
        let r = rig(&[("wlan0", 2), ("veth0", DEVICE_VETH)]);
        let e = r
            .applier
            .apply(&cfg(serde_json::json!([{"name": "wlan0", "dhcp": true}])))
            .await
            .unwrap_err();
        assert!(e.contains("wired interfaces only"), "{e}");
        r.applier
            .apply(&cfg(serde_json::json!([{"name": "veth0", "dhcp": true}])))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn validation_refuses_what_networkmanager_cannot_do() {
        let r = rig(&[("eth1", DEVICE_ETHERNET)]);
        let serve = cfg(serde_json::json!([{
            "name": "eth1", "addresses": ["10.0.0.1/24"],
            "dhcp_server": {"pool_offset": 100, "pool_size": 50, "lease_secs": 3600}
        }]));
        let e = r.applier.validate(&serve).unwrap_err();
        assert!(e.contains("cannot run a DHCP server"), "{e}");
        assert!(r.applier.apply(&serve).await.is_err());
        let bad = cfg(
            serde_json::json!([{"name": "eth1", "addresses": ["10.0.0.1/24"], "gateway": "10.9.9.9"}]),
        );
        assert!(r.applier.validate(&bad).is_err());
        assert!(r.nm.take().is_empty());
        assert_eq!(r.applier.backend(), "NetworkManager");
        assert!(r.applier.features().is_empty());
    }

    #[tokio::test]
    async fn describe_uses_the_shared_wording() {
        let r = rig(&[]);
        let lines = r
            .applier
            .describe(None, &cfg(serde_json::json!([lan("10.0.0.2/24")])))
            .await
            .unwrap();
        assert_eq!(lines, ["eth1: set to 10.0.0.2/24"]);
    }
}
