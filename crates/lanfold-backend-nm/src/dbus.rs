//! [`NmBus`] over the system bus. Only type conversion and method calls live here;
//! every decision is in the applier.

use std::collections::HashMap;

use lanfold_core::apply::BoxFuture;
use tokio::sync::OnceCell;
use zbus::{Connection, OwnedObjectPath, OwnedVariant, Proxy, Variant};

use crate::bus::{Device, NmBus, Profile};
use crate::settings::{NmValue, Settings, data_of};
use crate::wifi::{Ap, DEVICE_WIFI, STABLE_ID_PREFIX, WifiBus, WifiProfile};

const SERVICE: &str = "org.freedesktop.NetworkManager";
const NM_PATH: &str = "/org/freedesktop/NetworkManager";
const NM_IFACE: &str = "org.freedesktop.NetworkManager";
const SETTINGS_PATH: &str = "/org/freedesktop/NetworkManager/Settings";
const SETTINGS_IFACE: &str = "org.freedesktop.NetworkManager.Settings";
const CONNECTION_IFACE: &str = "org.freedesktop.NetworkManager.Settings.Connection";
const DEVICE_IFACE: &str = "org.freedesktop.NetworkManager.Device";
const PROPERTIES_IFACE: &str = "org.freedesktop.DBus.Properties";
const WIRELESS_IFACE: &str = "org.freedesktop.NetworkManager.Device.Wireless";
const AP_IFACE: &str = "org.freedesktop.NetworkManager.AccessPoint";
const ACTIVE_IFACE: &str = "org.freedesktop.NetworkManager.Connection.Active";
const UNKNOWN_DEVICE: &str = "org.freedesktop.NetworkManager.UnknownDevice";

type Raw = HashMap<String, HashMap<String, OwnedVariant>>;

/// The system bus connection, opened on first use (the agent starts even when
/// NetworkManager is not running yet).
#[derive(Debug, Default)]
pub struct SystemNm {
    conn: OnceCell<Connection>,
}

fn err(what: &str) -> impl Fn(zbus::Error) -> String + '_ {
    move |e| format!("{what}: {e}")
}

/// `NmValue` → the D-Bus variant NetworkManager expects.
pub(crate) fn to_variant(v: &NmValue) -> Variant<'static> {
    match v {
        NmValue::Str(s) => Variant::from(s.clone()),
        NmValue::Bytes(b) => Variant::from(b.clone()),
        NmValue::U32(n) => Variant::U32(*n),
        NmValue::I32(n) => Variant::I32(*n),
        NmValue::Bool(b) => Variant::Bool(*b),
        NmValue::U32s(v) => Variant::from(v.clone()),
        NmValue::ByteArrays(v) => Variant::from(v.clone()),
        NmValue::AddressData(v) => Variant::from(
            v.iter()
                .map(|(address, prefix)| {
                    HashMap::from([
                        ("address".to_owned(), Variant::from(address.clone())),
                        ("prefix".to_owned(), Variant::U32(*prefix)),
                    ])
                })
                .collect::<Vec<_>>(),
        ),
    }
}

/// `Settings` → `a{sa{sv}}`
pub(crate) fn to_wire(
    s: &Settings,
) -> HashMap<&'static str, HashMap<&'static str, Variant<'static>>> {
    s.iter()
        .map(|(section, keys)| {
            (
                *section,
                keys.iter().map(|(k, v)| (*k, to_variant(v))).collect(),
            )
        })
        .collect()
}

fn take_string(raw: &mut Raw, section: &str, key: &str) -> Option<String> {
    String::try_from(raw.get_mut(section)?.remove(key)?).ok()
}

fn profile_of(path: String, mut raw: Raw) -> Profile {
    let data = data_of(take_string(&mut raw, "connection", "stable-id").as_deref());
    Profile {
        uuid: take_string(&mut raw, "connection", "uuid").unwrap_or_default(),
        interface: take_string(&mut raw, "connection", "interface-name"),
        data,
        path,
    }
}

impl SystemNm {
    async fn conn(&self) -> Result<&Connection, String> {
        self.conn
            .get_or_try_init(|| async {
                Connection::system()
                    .await
                    .map_err(|e| format!("cannot connect to the system bus: {e}"))
            })
            .await
    }

    async fn proxy<'p>(&self, path: &'p str, iface: &'p str) -> Result<Proxy<'p>, String> {
        let conn = self.conn().await?;
        Proxy::new(conn, SERVICE, path, iface)
            .await
            .map_err(|e| format!("cannot reach NetworkManager: {e}"))
    }

    async fn property_u32(&self, path: &str, name: &str) -> Result<u32, String> {
        let p = self.proxy(path, PROPERTIES_IFACE).await?;
        let v: OwnedVariant = p
            .call("Get", &(DEVICE_IFACE, name))
            .await
            .map_err(err(name))?;
        u32::try_from(v).map_err(|e| format!("{name}: {e}"))
    }
}

impl NmBus for SystemNm {
    fn profiles(&self) -> BoxFuture<'_, Result<Vec<Profile>, String>> {
        Box::pin(async move {
            let settings = self.proxy(SETTINGS_PATH, SETTINGS_IFACE).await?;
            let paths: Vec<OwnedObjectPath> = settings
                .call("ListConnections", &())
                .await
                .map_err(err("ListConnections"))?;
            let mut out = Vec::with_capacity(paths.len());
            for path in paths {
                let path = path.as_str().to_owned();
                let c = self.proxy(&path, CONNECTION_IFACE).await?;
                // A profile deleted between the list and this call is simply gone.
                if let Ok(raw) = c.call::<_, _, Raw>("GetSettings", &()).await {
                    out.push(profile_of(path.clone(), raw));
                }
            }
            Ok(out)
        })
    }

    fn add<'a>(&'a self, settings: &'a Settings) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let p = self.proxy(SETTINGS_PATH, SETTINGS_IFACE).await?;
            let path: OwnedObjectPath = p
                .call("AddConnection", &(to_wire(settings),))
                .await
                .map_err(err("AddConnection"))?;
            Ok(path.as_str().to_owned())
        })
    }

    fn update<'a>(
        &'a self,
        path: &'a str,
        settings: &'a Settings,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let p = self.proxy(path, CONNECTION_IFACE).await?;
            p.call::<_, _, ()>("Update", &(to_wire(settings),))
                .await
                .map_err(err("Update"))
        })
    }

    fn delete<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let p = self.proxy(path, CONNECTION_IFACE).await?;
            p.call::<_, _, ()>("Delete", &())
                .await
                .map_err(err("Delete"))
        })
    }

    fn device<'a>(&'a self, interface: &'a str) -> BoxFuture<'a, Result<Option<Device>, String>> {
        Box::pin(async move {
            let nm = self.proxy(NM_PATH, NM_IFACE).await?;
            let path: OwnedObjectPath = match nm.call("GetDeviceByIpIface", &(interface,)).await {
                Ok(p) => p,
                Err(zbus::Error::MethodError(name, _, _)) if name.as_str() == UNKNOWN_DEVICE => {
                    return Ok(None);
                }
                Err(e) => return Err(format!("GetDeviceByIpIface: {e}")),
            };
            let path = path.as_str().to_owned();
            let kind = self.property_u32(&path, "DeviceType").await?;
            Ok(Some(Device { path, kind }))
        })
    }

    fn activate<'a>(
        &'a self,
        profile: &'a str,
        device: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let nm = self.proxy(NM_PATH, NM_IFACE).await?;
            let args = (
                zbus::ObjectPath::try_from(profile).map_err(|e| e.to_string())?,
                zbus::ObjectPath::try_from(device).map_err(|e| e.to_string())?,
                zbus::ObjectPath::try_from("/").map_err(|e| e.to_string())?,
            );
            let _active: OwnedObjectPath = nm
                .call("ActivateConnection", &args)
                .await
                .map_err(err("ActivateConnection"))?;
            Ok(())
        })
    }

    fn device_state<'a>(&'a self, device: &'a str) -> BoxFuture<'a, Result<u32, String>> {
        Box::pin(async move { self.property_u32(device, "State").await })
    }
}

impl SystemNm {
    async fn property(&self, path: &str, iface: &str, name: &str) -> Result<OwnedVariant, String> {
        let p = self.proxy(path, PROPERTIES_IFACE).await?;
        p.call("Get", &(iface, name)).await.map_err(err(name))
    }

    /// The object a property points at; `None` for "/" (nothing).
    async fn property_path(
        &self,
        path: &str,
        iface: &str,
        name: &str,
    ) -> Result<Option<String>, String> {
        let v = self.property(path, iface, name).await?;
        let p = OwnedObjectPath::try_from(v).map_err(|e| format!("{name}: {e}"))?;
        Ok((p.as_str() != "/").then(|| p.as_str().to_owned()))
    }

    async fn last_scan(&self, device: &str) -> Option<i64> {
        let v = self
            .property(device, WIRELESS_IFACE, "LastScan")
            .await
            .ok()?;
        i64::try_from(v).ok()
    }

    async fn ap(&self, path: &str) -> Result<Ap, String> {
        let p = self.proxy(path, PROPERTIES_IFACE).await?;
        let mut all: HashMap<String, OwnedVariant> = p
            .call("GetAll", &(AP_IFACE,))
            .await
            .map_err(err("GetAll"))?;
        let mut take = |k: &str| {
            all.remove(k)
                .ok_or_else(|| format!("access point without {k}"))
        };
        let u32_of = |v: OwnedVariant| u32::try_from(v).map_err(|e| e.to_string());
        Ok(Ap {
            ssid: Vec::<u8>::try_from(take("Ssid")?).map_err(|e| e.to_string())?,
            bssid: String::try_from(take("HwAddress")?).map_err(|e| e.to_string())?,
            signal: u8::try_from(take("Strength")?).map_err(|e| e.to_string())?,
            frequency: u32_of(take("Frequency")?)?,
            flags: u32_of(take("Flags")?)?,
            wpa: u32_of(take("WpaFlags")?)?,
            rsn: u32_of(take("RsnFlags")?)?,
        })
    }
}

impl WifiBus for SystemNm {
    fn wifi_device<'a>(
        &'a self,
        interface: &'a str,
    ) -> BoxFuture<'a, Result<Option<String>, String>> {
        Box::pin(async move {
            Ok(NmBus::device(self, interface)
                .await?
                .filter(|d| d.kind == DEVICE_WIFI)
                .map(|d| d.path))
        })
    }

    fn scan<'a>(&'a self, device: &'a str) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let before = self.last_scan(device).await;
            let Ok(p) = self.proxy(device, WIRELESS_IFACE).await else {
                return;
            };
            let options: HashMap<&str, Variant<'_>> = HashMap::new();
            // Refused when the last scan was seconds ago: the list we have is current enough.
            if p.call::<_, _, ()>("RequestScan", &(options,))
                .await
                .is_err()
            {
                return;
            }
            for _ in 0..24 {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                if self.last_scan(device).await != before {
                    return;
                }
            }
        })
    }

    fn access_points<'a>(&'a self, device: &'a str) -> BoxFuture<'a, Result<Vec<Ap>, String>> {
        Box::pin(async move {
            let p = self.proxy(device, WIRELESS_IFACE).await?;
            let paths: Vec<OwnedObjectPath> = p
                .call("GetAllAccessPoints", &())
                .await
                .map_err(err("GetAllAccessPoints"))?;
            let mut out = Vec::with_capacity(paths.len());
            for path in paths {
                // An access point that vanished between the list and the read is skipped.
                if let Ok(ap) = self.ap(path.as_str()).await {
                    out.push(ap);
                }
            }
            Ok(out)
        })
    }

    fn active_bssid<'a>(
        &'a self,
        device: &'a str,
    ) -> BoxFuture<'a, Result<Option<String>, String>> {
        Box::pin(async move {
            match self
                .property_path(device, WIRELESS_IFACE, "ActiveAccessPoint")
                .await?
            {
                Some(p) => Ok(self.ap(&p).await.ok().map(|a| a.bssid)),
                None => Ok(None),
            }
        })
    }

    fn active_profile<'a>(
        &'a self,
        device: &'a str,
    ) -> BoxFuture<'a, Result<Option<String>, String>> {
        Box::pin(async move {
            match self
                .property_path(device, DEVICE_IFACE, "ActiveConnection")
                .await?
            {
                Some(active) => {
                    self.property_path(&active, ACTIVE_IFACE, "Connection")
                        .await
                }
                None => Ok(None),
            }
        })
    }

    fn wifi_profiles(&self) -> BoxFuture<'_, Result<Vec<WifiProfile>, String>> {
        Box::pin(async move {
            let settings = self.proxy(SETTINGS_PATH, SETTINGS_IFACE).await?;
            let paths: Vec<OwnedObjectPath> = settings
                .call("ListConnections", &())
                .await
                .map_err(err("ListConnections"))?;
            let mut out = Vec::new();
            for path in paths {
                let path = path.as_str().to_owned();
                let c = self.proxy(&path, CONNECTION_IFACE).await?;
                let Ok(mut raw) = c.call::<_, _, Raw>("GetSettings", &()).await else {
                    continue;
                };
                let Some(ssid) = raw
                    .get_mut("802-11-wireless")
                    .and_then(|w| w.remove("ssid"))
                    .and_then(|v| Vec::<u8>::try_from(v).ok())
                else {
                    continue; // not a Wi-Fi profile
                };
                let ours = take_string(&mut raw, "connection", "stable-id")
                    .is_some_and(|s| s.starts_with(STABLE_ID_PREFIX));
                out.push(WifiProfile { path, ssid, ours });
            }
            Ok(out)
        })
    }

    fn add_and_activate<'a>(
        &'a self,
        settings: &'a Settings,
        device: &'a str,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let nm = self.proxy(NM_PATH, NM_IFACE).await?;
            let dev = zbus::ObjectPath::try_from(device).map_err(|e| e.to_string())?;
            let none = zbus::ObjectPath::try_from("/").map_err(|e| e.to_string())?;
            let (profile, _active): (OwnedObjectPath, OwnedObjectPath) = nm
                .call("AddAndActivateConnection", &(to_wire(settings), dev, none))
                .await
                .map_err(err("AddAndActivateConnection"))?;
            Ok(profile.as_str().to_owned())
        })
    }

    fn start<'a>(&'a self, profile: &'a str, device: &'a str) -> BoxFuture<'a, Result<(), String>> {
        NmBus::activate(self, profile, device)
    }

    fn remove<'a>(&'a self, profile: &'a str) -> BoxFuture<'a, Result<(), String>> {
        NmBus::delete(self, profile)
    }

    fn state<'a>(&'a self, device: &'a str) -> BoxFuture<'a, Result<u32, String>> {
        NmBus::device_state(self, device)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::settings::render;
    use lanfold_proto::network::InterfaceConfig;

    #[test]
    fn settings_marshal_as_a_sa_sv() {
        let i: InterfaceConfig = serde_json::from_value(serde_json::json!({
            "name": "eth1", "addresses": ["192.168.1.1/24", "fd00::1/64"],
            "gateway": "192.168.1.254", "dns": ["1.1.1.1", "2606:4700:4700::1111"], "mtu": 1400
        }))
        .unwrap();
        let wire = to_wire(&render(&i, "{}"));
        let ctxt = zbus::wire::serialized::Context::new(zbus::wire::LE, 0);
        let bytes = zbus::wire::to_bytes(ctxt, &wire).unwrap();
        let (back, _): (HashMap<String, HashMap<String, OwnedVariant>>, _) =
            bytes.deserialize().unwrap();
        assert_eq!(
            <HashMap<&str, HashMap<&str, Variant<'_>>> as zbus::wire::Type>::SIGNATURE.to_string(),
            "a{sa{sv}}"
        );
        let sig = |s: &str, k: &str| {
            Variant::try_from(&back[s][k])
                .unwrap()
                .value_signature()
                .to_string()
        };
        assert_eq!(sig("connection", "id"), "s");
        assert_eq!(sig("connection", "autoconnect"), "b");
        assert_eq!(sig("connection", "autoconnect-priority"), "i");
        assert_eq!(sig("connection", "stable-id"), "s");
        assert_eq!(sig("802-3-ethernet", "mtu"), "u");
        assert_eq!(sig("ipv4", "address-data"), "aa{sv}");
        assert_eq!(sig("ipv4", "dns"), "au");
        assert_eq!(sig("ipv6", "dns"), "aay");
    }

    #[test]
    fn a_profile_is_read_back_from_get_settings() {
        let i: InterfaceConfig =
            serde_json::from_value(serde_json::json!({"name": "eth1", "dhcp": true})).unwrap();
        let wire = to_wire(&render(&i, r#"{"x":1}"#));
        let ctxt = zbus::wire::serialized::Context::new(zbus::wire::LE, 0);
        let bytes = zbus::wire::to_bytes(ctxt, &wire).unwrap();
        let (raw, _): (Raw, _) = bytes.deserialize().unwrap();
        let p = profile_of("/p".into(), raw);
        assert_eq!(p.interface.as_deref(), Some("eth1"));
        assert_eq!(p.uuid, crate::settings::uuid_for("eth1"));
        assert_eq!(p.data["org.lanfold.managed"], "1");
        assert_eq!(p.data["org.lanfold.config"], r#"{"x":1}"#);
    }

    /// Read-only look at the machine's own NetworkManager: lists profiles and looks
    /// up the loopback-free devices. Changes nothing. `cargo test -- --ignored live_`.
    #[tokio::test]
    #[ignore = "needs a running NetworkManager"]
    async fn live_read_only() {
        let nm = SystemNm::default();
        let profiles = nm.profiles().await.unwrap();
        eprintln!("{} profiles", profiles.len());
        for p in &profiles {
            eprintln!("  {} {:?} {:?}", p.uuid, p.interface, p.data.keys());
        }
        assert!(nm.device("lanfold-none0").await.unwrap().is_none());
        for name in std::fs::read_dir("/sys/class/net").unwrap() {
            let name = name.unwrap().file_name().into_string().unwrap();
            if let Some(d) = nm.device(&name).await.unwrap() {
                let state = nm.device_state(&d.path).await.unwrap();
                eprintln!("  {name}: type {} state {state}", d.kind);
            }
        }
    }

    /// Reads the access points NetworkManager already knows and the joined one. No scan is
    /// requested and nothing changes. `cargo test -- --ignored live_wifi`.
    #[tokio::test]
    #[ignore = "needs a running NetworkManager with a Wi-Fi device"]
    async fn live_wifi_read_only() {
        let nm = SystemNm::default();
        for name in std::fs::read_dir("/sys/class/net").unwrap() {
            let name = name.unwrap().file_name().into_string().unwrap();
            let Some(dev) = WifiBus::wifi_device(&nm, &name).await.unwrap() else {
                continue;
            };
            let aps = WifiBus::access_points(&nm, &dev).await.unwrap();
            let bssid = WifiBus::active_bssid(&nm, &dev).await.unwrap();
            let profile = WifiBus::active_profile(&nm, &dev).await.unwrap();
            eprintln!(
                "{name}: {} access points, joined {bssid:?}, profile {profile:?}",
                aps.len()
            );
            for a in aps.iter().take(5) {
                eprintln!(
                    "  {:?} {} {}% sec {:?}",
                    String::from_utf8_lossy(&a.ssid),
                    a.bssid,
                    a.signal,
                    crate::wifi::security_of(a.flags, a.wpa, a.rsn)
                );
            }
            eprintln!(
                "{} wifi profiles",
                WifiBus::wifi_profiles(&nm).await.unwrap().len()
            );
        }
    }
}
