//! `InterfaceConfig` → a NetworkManager connection profile (`a{sa{sv}}`), as plain
//! data so it can be checked without a bus. The D-Bus layer only converts types.
//!
//! The profile carries its own proof of ownership: NetworkManager's `user` setting
//! holds a marker key and the [`InterfaceConfig`] it was made from. A profile
//! without the marker is the user's and is never edited or deleted.

use std::collections::BTreeMap;
use std::net::IpAddr;

use lanfold_proto::network::{InterfaceConfig, parse_cidr};

/// Key (in a profile's `data`) that marks it as Lanfold's.
pub const MARKER_KEY: &str = "org.lanfold.managed";
/// Key holding the [`InterfaceConfig`] (JSON) the profile was rendered from.
pub const CONFIG_KEY: &str = "org.lanfold.config";
const STABLE_ID_PREFIX: &str = "lanfold:";

/// What [`render`] stored in `stable-id`, as the profile's `data`: empty for a
/// profile that is not Lanfold's.
pub fn data_of(stable_id: Option<&str>) -> BTreeMap<String, String> {
    match stable_id.and_then(|s| s.strip_prefix(STABLE_ID_PREFIX)) {
        Some(json) => BTreeMap::from([
            (MARKER_KEY.to_owned(), "1".to_owned()),
            (CONFIG_KEY.to_owned(), json.to_owned()),
        ]),
        None => BTreeMap::new(),
    }
}

/// Above NetworkManager's default (0), so Lanfold's profile wins at boot over the
/// distro's own profile for the same device. The user's profile is left in place.
pub const AUTOCONNECT_PRIORITY: i32 = 100;

/// A value in a settings dictionary, in the D-Bus type NetworkManager expects.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NmValue {
    /// `s`
    Str(String),
    /// `ay`: raw bytes (an SSID).
    Bytes(Vec<u8>),
    /// `u`
    U32(u32),
    /// `i`
    I32(i32),
    /// `b`
    Bool(bool),
    /// `au`: IPv4 addresses in network byte order.
    U32s(Vec<u32>),
    /// `aay`: IPv6 addresses as 16 bytes each.
    ByteArrays(Vec<Vec<u8>>),
    /// `aa{sv}` with `address` (`s`) and `prefix` (`u`): `ipv4/ipv6.address-data`.
    AddressData(Vec<(String, u32)>),
}

pub type Section = BTreeMap<&'static str, NmValue>;
pub type Settings = BTreeMap<&'static str, Section>;

/// A stable UUID for an interface's profile, so a restore recreates the same one.
/// The shape of a version 4 UUID; the bits come from a 128-bit FNV-1a of the name.
pub fn uuid_for(interface: &str) -> String {
    let mut h: u128 = 0x6c62_272e_07bb_0142_62b8_2175_6295_c58d;
    for b in "lanfold:".bytes().chain(interface.bytes()) {
        h ^= u128::from(b);
        h = h.wrapping_mul(0x0000_0000_0100_0000_0000_0000_0000_013b);
    }
    let mut bytes = h.to_be_bytes();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

/// `(address, prefix)` pairs, as `address-data` wants them.
type Addresses = Vec<(String, u32)>;

fn split(i: &InterfaceConfig) -> (Addresses, Addresses) {
    let mut v4 = Vec::new();
    let mut v6 = Vec::new();
    for a in &i.addresses {
        // Validated already; an address that does not parse is skipped, never guessed.
        if let Ok((ip, prefix)) = parse_cidr(a) {
            let entry = (ip.to_string(), u32::from(prefix));
            if ip.is_ipv4() { &mut v4 } else { &mut v6 }.push(entry);
        }
    }
    (v4, v6)
}

/// The full profile for one interface. `config_json` is the [`InterfaceConfig`] as
/// stored in the marker; the caller serializes it once.
pub fn render(i: &InterfaceConfig, config_json: &str) -> Settings {
    let (v4, v6) = split(i);
    let mut s = Settings::new();

    let mut connection = Section::new();
    connection.insert("id", NmValue::Str(format!("Lanfold {}", i.name)));
    connection.insert("uuid", NmValue::Str(uuid_for(&i.name)));
    connection.insert("type", NmValue::Str("802-3-ethernet".into()));
    connection.insert("interface-name", NmValue::Str(i.name.clone()));
    // The marker and the configuration live in `stable-id`, a plain string that every
    // NetworkManager keeps. `user.data` is the obvious home but does not survive
    // Ubuntu's netplan-backed profile storage: it is dropped on the way back.
    connection.insert(
        "stable-id",
        NmValue::Str(format!("{STABLE_ID_PREFIX}{config_json}")),
    );
    connection.insert("autoconnect", NmValue::Bool(true));
    connection.insert("autoconnect-priority", NmValue::I32(AUTOCONNECT_PRIORITY));
    s.insert("connection", connection);

    let mut ethernet = Section::new();
    if let Some(mtu) = i.mtu {
        ethernet.insert("mtu", NmValue::U32(mtu));
    }
    s.insert("802-3-ethernet", ethernet);

    let dns4: Vec<u32> = i
        .dns
        .iter()
        .filter_map(|d| match d {
            // NetworkManager reads each `u` as an `in_addr_t`: the octets in memory order.
            IpAddr::V4(v) => Some(u32::from_ne_bytes(v.octets())),
            IpAddr::V6(_) => None,
        })
        .collect();
    let dns6: Vec<Vec<u8>> = i
        .dns
        .iter()
        .filter_map(|d| match d {
            IpAddr::V6(v) => Some(v.octets().to_vec()),
            IpAddr::V4(_) => None,
        })
        .collect();

    let mut ipv4 = Section::new();
    let method4 = if i.dhcp {
        "auto"
    } else if v4.is_empty() {
        "disabled"
    } else {
        "manual"
    };
    ipv4.insert("method", NmValue::Str(method4.into()));
    if !v4.is_empty() {
        ipv4.insert("address-data", NmValue::AddressData(v4));
    }
    if let Some(IpAddr::V4(gw)) = i.gateway {
        ipv4.insert("gateway", NmValue::Str(gw.to_string()));
    }
    if !dns4.is_empty() {
        ipv4.insert("dns", NmValue::U32s(dns4));
    }
    s.insert("ipv4", ipv4);

    let mut ipv6 = Section::new();
    // Router advertisements stay on unless addresses are given, like networkd's default.
    let method6 = if v6.is_empty() { "auto" } else { "manual" };
    ipv6.insert("method", NmValue::Str(method6.into()));
    if !v6.is_empty() {
        ipv6.insert("address-data", NmValue::AddressData(v6));
    }
    if let Some(IpAddr::V6(gw)) = i.gateway {
        ipv6.insert("gateway", NmValue::Str(gw.to_string()));
    }
    if !dns6.is_empty() {
        ipv6.insert("dns", NmValue::ByteArrays(dns6));
    }
    s.insert("ipv6", ipv6);
    s
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn iface(json: serde_json::Value) -> InterfaceConfig {
        serde_json::from_value(json).unwrap()
    }

    fn get<'a>(s: &'a Settings, section: &str, key: &str) -> Option<&'a NmValue> {
        s.get(section)?.get(key)
    }

    #[test]
    fn a_static_interface_renders_exactly() {
        let i = iface(serde_json::json!({
            "name": "eth1", "addresses": ["192.168.1.1/24", "fd00::1/64"],
            "gateway": "192.168.1.254", "dns": ["1.1.1.1", "2606:4700:4700::1111"], "mtu": 1400
        }));
        let s = render(&i, "{json}");
        let str = |v: &str| NmValue::Str(v.into());

        assert_eq!(get(&s, "connection", "id"), Some(&str("Lanfold eth1")));
        assert_eq!(get(&s, "connection", "type"), Some(&str("802-3-ethernet")));
        assert_eq!(get(&s, "connection", "interface-name"), Some(&str("eth1")));
        assert_eq!(
            get(&s, "connection", "autoconnect"),
            Some(&NmValue::Bool(true))
        );
        assert_eq!(
            get(&s, "connection", "autoconnect-priority"),
            Some(&NmValue::I32(100))
        );
        assert_eq!(
            get(&s, "connection", "stable-id"),
            Some(&NmValue::Str("lanfold:{json}".into()))
        );
        let data = data_of(Some("lanfold:{json}"));
        assert_eq!(data[MARKER_KEY], "1");
        assert_eq!(data[CONFIG_KEY], "{json}");
        assert!(data_of(Some("mine")).is_empty() && data_of(None).is_empty());
        assert_eq!(get(&s, "802-3-ethernet", "mtu"), Some(&NmValue::U32(1400)));

        assert_eq!(get(&s, "ipv4", "method"), Some(&str("manual")));
        assert_eq!(
            get(&s, "ipv4", "address-data"),
            Some(&NmValue::AddressData(vec![("192.168.1.1".into(), 24)]))
        );
        assert_eq!(get(&s, "ipv4", "gateway"), Some(&str("192.168.1.254")));
        // 1.1.1.1 in memory order is the same whatever the host's endianness.
        assert_eq!(
            get(&s, "ipv4", "dns"),
            Some(&NmValue::U32s(vec![u32::from_ne_bytes([1, 1, 1, 1])]))
        );

        assert_eq!(get(&s, "ipv6", "method"), Some(&str("manual")));
        assert_eq!(
            get(&s, "ipv6", "address-data"),
            Some(&NmValue::AddressData(vec![("fd00::1".into(), 64)]))
        );
        assert_eq!(get(&s, "ipv6", "gateway"), None, "the gateway is IPv4");
        let v6dns: std::net::Ipv6Addr = "2606:4700:4700::1111".parse().unwrap();
        assert_eq!(
            get(&s, "ipv6", "dns"),
            Some(&NmValue::ByteArrays(vec![v6dns.octets().to_vec()]))
        );
    }

    #[test]
    fn dhcp_and_ipv6_only_pick_the_right_methods() {
        let s = render(
            &iface(serde_json::json!({"name": "wan0", "dhcp": true})),
            "",
        );
        assert_eq!(
            get(&s, "ipv4", "method"),
            Some(&NmValue::Str("auto".into()))
        );
        assert_eq!(get(&s, "ipv4", "address-data"), None);
        assert_eq!(
            get(&s, "ipv6", "method"),
            Some(&NmValue::Str("auto".into()))
        );
        assert_eq!(get(&s, "802-3-ethernet", "mtu"), None);
        assert!(
            s.contains_key("802-3-ethernet"),
            "the type's own setting is always sent"
        );

        let s = render(
            &iface(
                serde_json::json!({"name": "lan6", "addresses": ["fd00::1/64"], "gateway": "fd00::fe"}),
            ),
            "",
        );
        assert_eq!(
            get(&s, "ipv4", "method"),
            Some(&NmValue::Str("disabled".into()))
        );
        assert_eq!(
            get(&s, "ipv6", "gateway"),
            Some(&NmValue::Str("fd00::fe".into()))
        );
    }

    #[test]
    fn uuids_are_stable_distinct_and_well_formed() {
        let a = uuid_for("eth1");
        assert_eq!(a, uuid_for("eth1"));
        assert_ne!(a, uuid_for("eth2"));
        assert_eq!(a.len(), 36);
        let parts: Vec<&str> = a.split('-').collect();
        assert_eq!(
            parts.iter().map(|p| p.len()).collect::<Vec<_>>(),
            [8, 4, 4, 4, 12]
        );
        assert!(parts[2].starts_with('4'), "version 4: {a}");
        assert!(
            matches!(&parts[3][..1], "8" | "9" | "a" | "b"),
            "variant: {a}"
        );
        assert!(a.bytes().all(|b| b == b'-' || b.is_ascii_hexdigit()));
    }
}
