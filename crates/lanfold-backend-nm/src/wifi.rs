//! Scanning for Wi-Fi networks and joining one through NetworkManager. The decisions live here
//! behind [`WifiBus`] (so tests can script NetworkManager); `crate::dbus` is the real bus.
//!
//! Lanfold owns only the profiles it creates here: they carry `stable-id = lanfold-wifi:<ssid>`.
//! A profile of the user's (same SSID, saved with the desktop or `nmcli`) is used when no
//! passphrase is given, and is never edited or deleted.

use std::sync::Arc;
use std::time::{Duration, Instant};

use lanfold_core::apply::BoxFuture;
use lanfold_core::wifi::WifiClient;
use lanfold_proto::wifi::{JoinRequest, NetSecurity, Network, Scan};

use crate::bus::{STATE_ACTIVATED, STATE_FAILED};
use crate::settings::{NmValue, Section, Settings};

/// `NM_DEVICE_TYPE_WIFI`
pub const DEVICE_WIFI: u32 = 2;
/// Marks a profile this module made.
pub const STABLE_ID_PREFIX: &str = "lanfold-wifi:";

/// One access point, as NetworkManager reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ap {
    pub ssid: Vec<u8>,
    pub bssid: String,
    pub signal: u8,
    pub frequency: u32,
    /// `NM_802_11_AP_FLAGS` (bit 0: privacy)
    pub flags: u32,
    /// `NM_802_11_AP_SEC_*`
    pub wpa: u32,
    pub rsn: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WifiProfile {
    pub path: String,
    pub ssid: Vec<u8>,
    /// Made by Lanfold (see the module doc).
    pub ours: bool,
}

pub trait WifiBus: Send + Sync {
    /// D-Bus path of the Wi-Fi device with that kernel name; `None` if there is none.
    fn wifi_device<'a>(
        &'a self,
        interface: &'a str,
    ) -> BoxFuture<'a, Result<Option<String>, String>>;
    /// Asks for a scan and waits a few seconds for it. Best effort: NetworkManager refuses
    /// scans that come too soon after the last one, and the old list is still good then.
    fn scan<'a>(&'a self, device: &'a str) -> BoxFuture<'a, ()>;
    fn access_points<'a>(&'a self, device: &'a str) -> BoxFuture<'a, Result<Vec<Ap>, String>>;
    /// BSSID of the access point the device is joined to.
    fn active_bssid<'a>(&'a self, device: &'a str)
    -> BoxFuture<'a, Result<Option<String>, String>>;
    /// Path of the profile the device is using now.
    fn active_profile<'a>(
        &'a self,
        device: &'a str,
    ) -> BoxFuture<'a, Result<Option<String>, String>>;
    fn wifi_profiles(&self) -> BoxFuture<'_, Result<Vec<WifiProfile>, String>>;
    /// Stores a profile and starts it; returns the new profile's path.
    fn add_and_activate<'a>(
        &'a self,
        settings: &'a Settings,
        device: &'a str,
    ) -> BoxFuture<'a, Result<String, String>>;
    fn start<'a>(&'a self, profile: &'a str, device: &'a str) -> BoxFuture<'a, Result<(), String>>;
    fn remove<'a>(&'a self, profile: &'a str) -> BoxFuture<'a, Result<(), String>>;
    fn state<'a>(&'a self, device: &'a str) -> BoxFuture<'a, Result<u32, String>>;
}

/// `NM_802_11_AP_SEC_KEY_MGMT_*`
const KM_PSK: u32 = 0x100;
const KM_8021X: u32 = 0x200;
const KM_SAE: u32 = 0x400;
const KM_OWE: u32 = 0x800;

pub fn security_of(flags: u32, wpa: u32, rsn: u32) -> NetSecurity {
    let km = wpa | rsn;
    if km & KM_PSK != 0 {
        NetSecurity::Psk
    } else if km & KM_SAE != 0 {
        NetSecurity::Sae
    } else if km & KM_8021X != 0 {
        NetSecurity::Enterprise
    } else if km & KM_OWE != 0 {
        NetSecurity::Unsupported
    } else if flags & 1 != 0 {
        NetSecurity::Wep
    } else {
        NetSecurity::Open
    }
}

pub struct NmWifi<B> {
    bus: Arc<B>,
    /// How long a join may take before it counts as failed.
    join_timeout: Duration,
}

impl<B> std::fmt::Debug for NmWifi<B> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NmWifi").finish_non_exhaustive()
    }
}

impl<B: WifiBus> NmWifi<B> {
    pub fn with(bus: Arc<B>, join_timeout: Duration) -> Self {
        Self { bus, join_timeout }
    }

    async fn device(&self, interface: &str) -> Result<String, String> {
        self.bus
            .wifi_device(interface)
            .await?
            .ok_or_else(|| format!("{interface} is not a Wi-Fi interface NetworkManager manages"))
    }

    fn profile_settings(req: &JoinRequest, sec: NetSecurity) -> Settings {
        let mut s = Settings::new();
        let mut conn = Section::new();
        conn.insert("id", NmValue::Str(req.ssid.clone()));
        conn.insert("type", NmValue::Str("802-11-wireless".into()));
        conn.insert("interface-name", NmValue::Str(req.interface.clone()));
        conn.insert("autoconnect", NmValue::Bool(true));
        conn.insert(
            "stable-id",
            NmValue::Str(format!("{STABLE_ID_PREFIX}{}", req.ssid)),
        );
        s.insert("connection", conn);
        let mut wifi = Section::new();
        wifi.insert("ssid", NmValue::Bytes(req.ssid.clone().into_bytes()));
        wifi.insert("mode", NmValue::Str("infrastructure".into()));
        s.insert("802-11-wireless", wifi);
        if sec != NetSecurity::Open
            && let Some(pass) = &req.passphrase
        {
            let mut w = Section::new();
            let km = if sec == NetSecurity::Sae {
                "sae"
            } else {
                "wpa-psk"
            };
            w.insert("key-mgmt", NmValue::Str(km.into()));
            w.insert("psk", NmValue::Str(pass.clone()));
            s.insert("802-11-wireless-security", w);
        }
        s
    }

    /// Waits until the device runs `profile`; `Err` when it fails or time runs out.
    async fn wait_for(&self, device: &str, profile: &str) -> Result<(), String> {
        let started = Instant::now();
        loop {
            let state = self.bus.state(device).await?;
            if state == STATE_ACTIVATED
                && self.bus.active_profile(device).await?.as_deref() == Some(profile)
            {
                return Ok(());
            }
            if state == STATE_FAILED {
                return Err(
                    "the connection failed (wrong passphrase, or the network refused it)".into(),
                );
            }
            if started.elapsed() >= self.join_timeout {
                return Err(format!(
                    "the connection did not come up in {} seconds",
                    self.join_timeout.as_secs()
                ));
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    async fn scan_inner(&self, interface: &str) -> Result<Scan, String> {
        let dev = self.device(interface).await?;
        self.bus.scan(&dev).await;
        let active = self.bus.active_bssid(&dev).await?;
        let mut best: Vec<Network> = Vec::new();
        for ap in self.bus.access_points(&dev).await? {
            let ssid = String::from_utf8_lossy(&ap.ssid).into_owned();
            if ssid.is_empty() {
                continue; // hidden
            }
            let net = Network {
                in_use: active.as_deref() == Some(ap.bssid.as_str()),
                security: security_of(ap.flags, ap.wpa, ap.rsn),
                ssid,
                bssid: ap.bssid,
                signal: ap.signal.min(100),
                frequency: ap.frequency,
            };
            match best.iter_mut().find(|n| n.ssid == net.ssid) {
                Some(old) if net.in_use || (!old.in_use && net.signal > old.signal) => *old = net,
                Some(_) => {}
                None => best.push(net),
            }
        }
        best.sort_by(|a, b| b.signal.cmp(&a.signal).then_with(|| a.ssid.cmp(&b.ssid)));
        Ok(Scan {
            interface: interface.to_owned(),
            networks: best,
        })
    }

    async fn join_inner(&self, req: &JoinRequest) -> Result<(), String> {
        req.validate()?;
        let dev = self.device(&req.interface).await?;
        let ap = self
            .bus
            .access_points(&dev)
            .await?
            .into_iter()
            .filter(|a| a.ssid == req.ssid.as_bytes())
            .max_by_key(|a| a.signal)
            .ok_or("that network is not in range (scan again)")?;
        let sec = security_of(ap.flags, ap.wpa, ap.rsn);
        if !sec.joinable() {
            return Err(format!(
                "this network uses {sec:?} security, which Lanfold cannot join yet"
            ));
        }
        let previous = self.bus.active_profile(&dev).await?;
        let profiles = self.bus.wifi_profiles().await?;
        let same: Vec<&WifiProfile> = profiles
            .iter()
            .filter(|p| p.ssid == req.ssid.as_bytes())
            .collect();

        let (target, created) = if req.passphrase.is_none() && sec != NetSecurity::Open {
            // Use what is saved (the user's own profile or one from an earlier join).
            let saved = same
                .first()
                .ok_or("this network needs its passphrase the first time")?;
            self.bus.start(&saved.path, &dev).await?;
            (saved.path.clone(), false)
        } else {
            // A new passphrase replaces the profile Lanfold made before; the user's own stay.
            for old in same.iter().filter(|p| p.ours) {
                self.bus.remove(&old.path).await?;
            }
            let path = self
                .bus
                .add_and_activate(&Self::profile_settings(req, sec), &dev)
                .await?;
            (path, true)
        };

        match self.wait_for(&dev, &target).await {
            Ok(()) => Ok(()),
            Err(why) => {
                if created {
                    let _ = self.bus.remove(&target).await;
                }
                let restored = match previous {
                    Some(p) if p != target => self.bus.start(&p, &dev).await.is_ok(),
                    _ => false,
                };
                Err(format!(
                    "{why}{}",
                    if restored {
                        "; the previous network was restored"
                    } else {
                        ""
                    }
                ))
            }
        }
    }
}

#[cfg(target_os = "linux")]
impl NmWifi<crate::dbus::SystemNm> {
    pub fn system() -> Self {
        Self::with(
            Arc::new(crate::dbus::SystemNm::default()),
            Duration::from_secs(30),
        )
    }
}

impl<B: WifiBus + 'static> WifiClient for NmWifi<B> {
    fn scan<'a>(&'a self, interface: &'a str) -> BoxFuture<'a, Result<Scan, String>> {
        Box::pin(self.scan_inner(interface))
    }

    fn join<'a>(&'a self, req: &'a JoinRequest) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(self.join_inner(req))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct State {
        aps: Vec<Ap>,
        profiles: Vec<WifiProfile>,
        active: Option<String>,
        active_bssid: Option<String>,
        /// What the device reports on each poll after a start, then the last one repeats.
        states: Vec<u32>,
        /// The profile a start leads to when it works.
        starting: Option<String>,
        log: Vec<String>,
        added: Vec<Settings>,
    }

    #[derive(Default)]
    struct Fake(Mutex<State>);

    impl WifiBus for Fake {
        fn wifi_device<'a>(&'a self, i: &'a str) -> BoxFuture<'a, Result<Option<String>, String>> {
            Box::pin(async move { Ok((i == "wlan0").then(|| "/dev/1".to_owned())) })
        }
        fn scan<'a>(&'a self, _: &'a str) -> BoxFuture<'a, ()> {
            Box::pin(async {})
        }
        fn access_points<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Result<Vec<Ap>, String>> {
            Box::pin(async move { Ok(self.0.lock().unwrap().aps.clone()) })
        }
        fn active_bssid<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Result<Option<String>, String>> {
            Box::pin(async move { Ok(self.0.lock().unwrap().active_bssid.clone()) })
        }
        fn active_profile<'a>(
            &'a self,
            _: &'a str,
        ) -> BoxFuture<'a, Result<Option<String>, String>> {
            Box::pin(async move { Ok(self.0.lock().unwrap().active.clone()) })
        }
        fn wifi_profiles(&self) -> BoxFuture<'_, Result<Vec<WifiProfile>, String>> {
            Box::pin(async move { Ok(self.0.lock().unwrap().profiles.clone()) })
        }
        fn add_and_activate<'a>(
            &'a self,
            s: &'a Settings,
            _: &'a str,
        ) -> BoxFuture<'a, Result<String, String>> {
            Box::pin(async move {
                let mut st = self.0.lock().unwrap();
                st.added.push(s.clone());
                st.log.push("add".into());
                st.starting = Some("/new".into());
                Ok("/new".to_owned())
            })
        }
        fn start<'a>(&'a self, p: &'a str, _: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                let mut st = self.0.lock().unwrap();
                st.log.push(format!("activate {p}"));
                st.starting = Some(p.to_owned());
                Ok(())
            })
        }
        fn remove<'a>(&'a self, p: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                let mut st = self.0.lock().unwrap();
                st.log.push(format!("delete {p}"));
                st.profiles.retain(|x| x.path != p);
                Ok(())
            })
        }
        fn state<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Result<u32, String>> {
            Box::pin(async move {
                let mut st = self.0.lock().unwrap();
                let s = if st.states.len() > 1 {
                    st.states.remove(0)
                } else {
                    st.states[0]
                };
                if s == STATE_ACTIVATED {
                    st.active = st.starting.clone();
                }
                Ok(s)
            })
        }
    }

    fn ap(ssid: &str, bssid: &str, signal: u8, rsn: u32) -> Ap {
        Ap {
            ssid: ssid.into(),
            bssid: bssid.into(),
            signal,
            frequency: 2412,
            flags: u32::from(rsn != 0),
            wpa: 0,
            rsn,
        }
    }

    fn client(f: Fake) -> (NmWifi<Fake>, Arc<Fake>) {
        let bus = Arc::new(f);
        (NmWifi::with(bus.clone(), Duration::from_millis(600)), bus)
    }

    fn join(ssid: &str, pass: Option<&str>) -> JoinRequest {
        JoinRequest {
            interface: "wlan0".into(),
            ssid: ssid.into(),
            passphrase: pass.map(Into::into),
        }
    }

    #[test]
    fn security_comes_from_the_key_management_bits() {
        assert_eq!(security_of(0, 0, 0), NetSecurity::Open);
        assert_eq!(security_of(1, 0, 0), NetSecurity::Wep);
        assert_eq!(security_of(1, 0, KM_PSK), NetSecurity::Psk);
        assert_eq!(security_of(1, KM_PSK, KM_PSK | KM_SAE), NetSecurity::Psk);
        assert_eq!(security_of(1, 0, KM_SAE), NetSecurity::Sae);
        assert_eq!(security_of(1, 0, KM_8021X), NetSecurity::Enterprise);
        assert_eq!(security_of(0, 0, KM_OWE), NetSecurity::Unsupported);
    }

    #[tokio::test]
    async fn a_scan_keeps_the_strongest_per_name_hides_hidden_ones_and_marks_the_one_in_use() {
        let f = Fake::default();
        {
            let mut st = f.0.lock().unwrap();
            st.aps = vec![
                ap("home", "aa:01", 40, KM_PSK),
                ap("home", "aa:02", 80, KM_PSK),
                ap("", "aa:03", 99, 0),
                ap("cafe", "bb:01", 60, 0),
            ];
            st.active_bssid = Some("aa:01".into());
        }
        let (c, _) = client(f);
        let scan = c.scan("wlan0").await.unwrap();
        let names: Vec<_> = scan
            .networks
            .iter()
            .map(|n| (n.ssid.as_str(), n.bssid.as_str(), n.in_use))
            .collect();
        // The one in use wins over a stronger access point of the same name.
        assert_eq!(names, [("cafe", "bb:01", false), ("home", "aa:01", true)]);
        assert!(c.scan("eth0").await.is_err());
    }

    #[tokio::test]
    async fn joining_with_a_passphrase_replaces_our_old_profile_and_waits_for_it() {
        let f = Fake::default();
        {
            let mut st = f.0.lock().unwrap();
            st.aps = vec![ap("home", "aa:01", 70, KM_PSK)];
            st.profiles = vec![
                WifiProfile {
                    path: "/ours".into(),
                    ssid: b"home".to_vec(),
                    ours: true,
                },
                WifiProfile {
                    path: "/users".into(),
                    ssid: b"home".to_vec(),
                    ours: false,
                },
            ];
            st.states = vec![40, 70, STATE_ACTIVATED];
        }
        let (c, bus) = client(f);
        c.join(&join("home", Some("longenough"))).await.unwrap();
        let st = bus.0.lock().unwrap();
        assert_eq!(st.log, ["delete /ours", "add"]);
        let s = &st.added[0];
        assert_eq!(
            s["802-11-wireless-security"]["psk"],
            NmValue::Str("longenough".into())
        );
        assert_eq!(
            s["802-11-wireless-security"]["key-mgmt"],
            NmValue::Str("wpa-psk".into())
        );
        assert_eq!(
            s["connection"]["stable-id"],
            NmValue::Str("lanfold-wifi:home".into())
        );
        assert_eq!(
            s["802-11-wireless"]["ssid"],
            NmValue::Bytes(b"home".to_vec())
        );
    }

    #[tokio::test]
    async fn a_failed_join_removes_the_new_profile_and_goes_back_to_the_old_network() {
        let f = Fake::default();
        {
            let mut st = f.0.lock().unwrap();
            st.aps = vec![ap("home", "aa:01", 70, KM_PSK)];
            st.active = Some("/before".into());
            st.states = vec![40, 60, STATE_FAILED];
        }
        let (c, bus) = client(f);
        let err = c.join(&join("home", Some("wrongpass1"))).await.unwrap_err();
        assert!(err.contains("restored"), "{err}");
        assert_eq!(
            bus.0.lock().unwrap().log,
            ["add", "delete /new", "activate /before"]
        );
    }

    #[tokio::test]
    async fn a_saved_network_joins_without_a_passphrase_and_a_new_one_asks_for_it() {
        let f = Fake::default();
        {
            let mut st = f.0.lock().unwrap();
            st.aps = vec![
                ap("home", "aa:01", 70, KM_PSK),
                ap("new", "cc:01", 50, KM_PSK),
            ];
            st.profiles = vec![WifiProfile {
                path: "/users".into(),
                ssid: b"home".to_vec(),
                ours: false,
            }];
            st.states = vec![STATE_ACTIVATED];
        }
        let (c, bus) = client(f);
        c.join(&join("home", None)).await.unwrap();
        assert_eq!(bus.0.lock().unwrap().log, ["activate /users"]);
        let err = c.join(&join("new", None)).await.unwrap_err();
        assert!(err.contains("passphrase"), "{err}");
    }

    #[tokio::test]
    async fn refuses_what_it_cannot_join_and_what_is_not_there() {
        let f = Fake::default();
        {
            let mut st = f.0.lock().unwrap();
            st.aps = vec![ap("corp", "aa:01", 70, KM_8021X)];
            st.states = vec![STATE_ACTIVATED];
        }
        let (c, bus) = client(f);
        assert!(
            c.join(&join("corp", Some("longenough")))
                .await
                .unwrap_err()
                .contains("Enterprise")
        );
        assert!(
            c.join(&join("gone", None))
                .await
                .unwrap_err()
                .contains("not in range")
        );
        assert!(c.join(&join("corp", Some("short"))).await.is_err());
        assert!(bus.0.lock().unwrap().log.is_empty());
    }

    #[tokio::test]
    async fn a_join_that_never_comes_up_times_out() {
        let f = Fake::default();
        {
            let mut st = f.0.lock().unwrap();
            st.aps = vec![ap("cafe", "bb:01", 60, 0)];
            st.states = vec![50];
        }
        let (c, _) = client(f);
        assert!(
            c.join(&join("cafe", None))
                .await
                .unwrap_err()
                .contains("did not come up")
        );
    }
}
