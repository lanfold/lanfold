//! hostapd.conf for one access point. Nothing here is free text: the SSID goes in as hex
//! (`ssid2=`), the passphrase is printable ASCII on one line (checked by `validate`),
//! everything else is a number or a fixed word.

use std::fmt::Write;

use lanfold_proto::wifi::{AccessPoint, Band, Security};

pub const MARKER: &str = "# Managed by Lanfold. Changes made here are overwritten.";

pub fn render(ap: &AccessPoint) -> String {
    let mut o = String::new();
    let mut line = |s: String| {
        o.push_str(&s);
        o.push('\n');
    };
    line(MARKER.to_owned());
    line(format!("interface={}", ap.interface));
    line("driver=nl80211".into());
    line(format!(
        "ssid2={}",
        ap.ssid.bytes().fold(String::new(), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
    ));
    line(format!("country_code={}", ap.country));
    line("ieee80211d=1".into());
    line(format!(
        "hw_mode={}",
        match ap.band {
            Band::Ghz2 => "g",
            Band::Ghz5 => "a",
        }
    ));
    line(format!("channel={}", ap.channel));
    line("ieee80211n=1".into());
    line("wmm_enabled=1".into());
    if ap.hidden {
        line("ignore_broadcast_ssid=1".into());
    }
    if ap.isolate_clients {
        line("ap_isolate=1".into());
    }
    if let (Some(pass), true) = (&ap.passphrase, ap.needs_passphrase()) {
        line("auth_algs=1".into());
        line("wpa=2".into());
        let (kms, pmf) = match ap.security {
            Security::Wpa2 => ("WPA-PSK", "0"),
            Security::Wpa3 => ("SAE", "2"),
            _ => ("WPA-PSK SAE", "1"),
        };
        line(format!("wpa_key_mgmt={kms}"));
        line("rsn_pairwise=CCMP".into());
        line(format!("ieee80211w={pmf}"));
        if ap.security != Security::Wpa2 {
            line("sae_require_mfp=1".into());
        }
        line(format!("wpa_passphrase={pass}"));
    }
    o
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use serde_json::json;

    use super::*;

    fn ap(v: serde_json::Value) -> AccessPoint {
        let mut base = json!({"interface": "wlan0", "ssid": "home", "passphrase": "correct horse",
            "band": "2g", "channel": 6, "country": "TH"});
        for (k, x) in v.as_object().unwrap() {
            base[k] = x.clone();
        }
        serde_json::from_value(base).unwrap()
    }

    #[test]
    fn a_wpa2_access_point_renders_exactly() {
        assert_eq!(
            render(&ap(json!({}))),
            format!(
                "{MARKER}\ninterface=wlan0\ndriver=nl80211\nssid2=686f6d65\ncountry_code=TH\nieee80211d=1\n\
                 hw_mode=g\nchannel=6\nieee80211n=1\nwmm_enabled=1\nauth_algs=1\nwpa=2\nwpa_key_mgmt=WPA-PSK\n\
                 rsn_pairwise=CCMP\nieee80211w=0\nwpa_passphrase=correct horse\n"
            )
        );
    }

    #[test]
    fn the_ssid_is_hex_so_no_text_can_become_a_setting() {
        let out = render(&ap(json!({"ssid": "x\"\nchannel=1 ไวไฟ"})));
        assert!(out.lines().filter(|l| l.starts_with("channel=")).count() == 1);
        let ssid = out.lines().find_map(|l| l.strip_prefix("ssid2=")).unwrap();
        assert!(ssid.bytes().all(|b| b.is_ascii_hexdigit()), "{ssid}");
    }

    #[test]
    fn security_modes_and_options() {
        let wpa3 = render(&ap(json!({"security": "wpa3"})));
        assert!(
            wpa3.contains("wpa_key_mgmt=SAE\n")
                && wpa3.contains("ieee80211w=2\n")
                && wpa3.contains("sae_require_mfp=1\n")
        );
        let mixed = render(&ap(json!({"security": "wpa2_wpa3"})));
        assert!(mixed.contains("wpa_key_mgmt=WPA-PSK SAE\n") && mixed.contains("ieee80211w=1\n"));
        let open = render(&ap(
            json!({"security": "open", "passphrase": null, "hidden": true, "isolate_clients": true, "band": "5g", "channel": 36}),
        ));
        assert!(!open.contains("wpa") && !open.contains("passphrase"));
        assert!(
            open.contains("hw_mode=a\n")
                && open.contains("ignore_broadcast_ssid=1\n")
                && open.contains("ap_isolate=1\n")
        );
    }
}
