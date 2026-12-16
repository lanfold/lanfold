//! Wi-Fi access points: the desired state of the hostapd backend. Structured and
//! validated here, so a backend file never holds anything that was not parsed first.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::network::is_ifname;

pub const MAX_APS: usize = 8;
pub const MIN_PASSPHRASE: usize = 8;
pub const MAX_PASSPHRASE: usize = 63;
/// 2.4 GHz channels allowed worldwide-ish; the country code narrows them in the driver.
pub const CHANNELS_2G: std::ops::RangeInclusive<u16> = 1..=13;
pub const CHANNELS_5G: [u16; 28] = [
    36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144,
    149, 153, 157, 161, 165, 169, 173, 177,
];

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WifiConfig {
    /// One access point per Wi-Fi interface.
    #[serde(default)]
    pub aps: Vec<AccessPoint>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Security {
    Open,
    #[default]
    Wpa2,
    Wpa3,
    Wpa2Wpa3,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Band {
    #[serde(rename = "2g")]
    Ghz2,
    #[serde(rename = "5g")]
    Ghz5,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccessPoint {
    pub interface: String,
    /// 1 to 32 bytes, any UTF-8.
    pub ssid: String,
    #[serde(default)]
    pub security: Security,
    /// 8 to 63 printable ASCII characters. Never sent back to a client: see
    /// `passphrase_set`. A save that leaves it out keeps the stored one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passphrase: Option<String>,
    /// Output only: a passphrase is stored.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub passphrase_set: bool,
    pub band: Band,
    pub channel: u16,
    /// Two capital letters (ISO 3166). The regulatory domain decides the power and channels.
    pub country: String,
    #[serde(default)]
    pub hidden: bool,
    /// Clients of this AP cannot talk to each other.
    #[serde(default)]
    pub isolate_clients: bool,
}

impl AccessPoint {
    pub fn needs_passphrase(&self) -> bool {
        self.security != Security::Open
    }

    fn validate(&self) -> Result<(), String> {
        let name = &self.interface;
        if !is_ifname(name) {
            return Err(format!("{name:?} is not an interface name"));
        }
        if self.ssid.is_empty() || self.ssid.len() > 32 {
            return Err(format!("{name}: the SSID must be 1 to 32 bytes"));
        }
        if self.ssid.chars().any(char::is_control) {
            return Err(format!("{name}: the SSID has a control character"));
        }
        match (self.needs_passphrase(), &self.passphrase) {
            (true, None) => return Err(format!("{name}: a secured network needs a passphrase")),
            (false, Some(_)) => return Err(format!("{name}: an open network has no passphrase")),
            (true, Some(p))
                if !(MIN_PASSPHRASE..=MAX_PASSPHRASE).contains(&p.len())
                    || !p.bytes().all(|b| (0x20..=0x7e).contains(&b)) =>
            {
                return Err(format!(
                    "{name}: the passphrase must be {MIN_PASSPHRASE} to {MAX_PASSPHRASE} printable ASCII characters"
                ));
            }
            _ => {}
        }
        let ok = match self.band {
            Band::Ghz2 => CHANNELS_2G.contains(&self.channel),
            Band::Ghz5 => CHANNELS_5G.contains(&self.channel),
        };
        if !ok {
            return Err(format!(
                "{name}: channel {} is not a channel of that band",
                self.channel
            ));
        }
        if self.country.len() != 2 || !self.country.bytes().all(|b| b.is_ascii_uppercase()) {
            return Err(format!(
                "{name}: the country must be two capital letters, like TH"
            ));
        }
        Ok(())
    }
}

impl WifiConfig {
    pub fn is_empty(&self) -> bool {
        self.aps.is_empty()
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.aps.len() > MAX_APS {
            return Err(format!("at most {MAX_APS} access points"));
        }
        let mut seen = BTreeSet::new();
        for ap in &self.aps {
            ap.validate()?;
            if !seen.insert(&ap.interface) {
                return Err(format!("interface {} has two access points", ap.interface));
            }
        }
        Ok(())
    }
}

fn band_text(b: Band) -> &'static str {
    match b {
        Band::Ghz2 => "2.4 GHz",
        Band::Ghz5 => "5 GHz",
    }
}

fn security_text(s: Security) -> &'static str {
    match s {
        Security::Open => "open",
        Security::Wpa2 => "WPA2",
        Security::Wpa3 => "WPA3",
        Security::Wpa2Wpa3 => "WPA2/WPA3",
    }
}

/// What applying `want` over `have` does, one line each. Never mentions a passphrase.
pub fn describe(have: &WifiConfig, want: &WifiConfig) -> Vec<String> {
    let mut out = Vec::new();
    for ap in &want.aps {
        let line = format!(
            "{}: access point {:?}, {} channel {}, {}",
            ap.interface,
            ap.ssid,
            band_text(ap.band),
            ap.channel,
            security_text(ap.security)
        );
        match have.aps.iter().find(|h| h.interface == ap.interface) {
            None => out.push(line),
            Some(h) if h != ap => out.push(format!("{line} (changed)")),
            _ => {}
        }
    }
    for h in &have.aps {
        if !want.aps.iter().any(|a| a.interface == h.interface) {
            out.push(format!(
                "{}: stop the access point {:?}",
                h.interface, h.ssid
            ));
        }
    }
    out
}

/// A Wi-Fi interface the machine has and what it can do, for the UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Radio {
    pub interface: String,
    pub phy: String,
    pub mac: Option<String>,
    /// `managed`, `AP`... as `iw` reports it.
    pub mode: String,
    pub supports_ap: bool,
    pub bands: Vec<Band>,
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use serde_json::json;

    use super::*;

    fn cfg(v: serde_json::Value) -> WifiConfig {
        serde_json::from_value(v).unwrap()
    }

    fn ap() -> serde_json::Value {
        json!({"interface": "wlan0", "ssid": "home", "passphrase": "correct horse",
               "band": "2g", "channel": 6, "country": "TH"})
    }

    #[test]
    fn a_plain_access_point_is_valid_and_defaults_to_wpa2() {
        let c = cfg(json!({"aps": [ap()]}));
        c.validate().unwrap();
        assert_eq!(c.aps[0].security, Security::Wpa2);
        assert!(WifiConfig::default().is_empty());
    }

    #[test]
    fn the_things_that_would_break_a_config_file_are_refused() {
        let with = |k: &str, v: serde_json::Value| {
            let mut a = ap();
            a[k] = v;
            cfg(json!({"aps": [a]})).validate()
        };
        assert!(with("interface", json!("wl\nan")).is_err());
        assert!(with("ssid", json!("")).is_err());
        assert!(with("ssid", json!("a".repeat(33))).is_err());
        assert!(with("ssid", json!("bad\nssid")).is_err());
        assert!(with("passphrase", json!("short")).is_err());
        assert!(with("passphrase", json!("x".repeat(64))).is_err());
        assert!(with("passphrase", json!("line\nbreak!")).is_err());
        assert!(with("channel", json!(14)).is_err());
        assert!(with("channel", json!(0)).is_err());
        assert!(
            with("band", json!("5g")).is_err(),
            "channel 6 is not a 5 GHz channel"
        );
        assert!(with("country", json!("th")).is_err());
        assert!(with("country", json!("THA")).is_err());
        assert!(with("ssid", json!("ไวไฟบ้าน")).is_ok());
        assert!(with("channel", json!(13)).is_ok());
    }

    #[test]
    fn open_networks_have_no_passphrase_and_secured_ones_need_one() {
        let mut open = ap();
        open["security"] = json!("open");
        assert!(cfg(json!({"aps": [open.clone()]})).validate().is_err());
        open.as_object_mut().unwrap().remove("passphrase");
        cfg(json!({"aps": [open]})).validate().unwrap();
        let mut secured = ap();
        secured.as_object_mut().unwrap().remove("passphrase");
        assert!(cfg(json!({"aps": [secured]})).validate().is_err());
    }

    #[test]
    fn an_interface_has_one_access_point() {
        assert!(cfg(json!({"aps": [ap(), ap()]})).validate().is_err());
    }

    #[test]
    fn describe_never_shows_the_passphrase() {
        let a = cfg(json!({"aps": [ap()]}));
        let mut other = ap();
        other["passphrase"] = json!("another secret");
        let b = cfg(json!({"aps": [other]}));
        let lines = describe(&WifiConfig::default(), &a);
        assert_eq!(
            lines,
            ["wlan0: access point \"home\", 2.4 GHz channel 6, WPA2"]
        );
        assert!(describe(&a, &b)[0].ends_with("(changed)"));
        assert!(describe(&a, &a).is_empty());
        assert_eq!(
            describe(&a, &WifiConfig::default()),
            ["wlan0: stop the access point \"home\""]
        );
        for l in describe(&a, &b).iter().chain(&lines) {
            assert!(!l.contains("secret") && !l.contains("horse"));
        }
    }
}
