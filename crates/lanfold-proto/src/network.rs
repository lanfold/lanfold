//! The network's desired state: per-interface addressing. Structured, so it can
//! be checked here and turned into backend files without parsing display text.
//!
//! Everything that ends up inside a `.network` file is validated: interface
//! names are restricted to safe characters, addresses are parsed, and a gateway
//! must be reachable from one of the interface's own addresses (the usual way to
//! lock yourself out is a gateway on the wrong subnet).

use std::collections::BTreeSet;
use std::net::IpAddr;

use serde::{Deserialize, Serialize};

pub const MAX_INTERFACES: usize = 64;
pub const MAX_ADDRESSES: usize = 16;
pub const MAX_DNS: usize = 8;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetworkConfig {
    #[serde(default)]
    pub interfaces: Vec<InterfaceConfig>,
}

/// How one interface gets its addresses. An interface that is not listed is left
/// exactly as the system has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InterfaceConfig {
    /// The kernel's name for it.
    pub name: String,
    /// Ask a DHCP server for an IPv4 address.
    #[serde(default)]
    pub dhcp: bool,
    /// Static addresses as `address/prefix`, e.g. `192.168.1.1/24`.
    #[serde(default)]
    pub addresses: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gateway: Option<IpAddr>,
    #[serde(default)]
    pub dns: Vec<IpAddr>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mtu: Option<u32>,
    /// Hand out IPv4 leases on this interface. The DNS servers it announces are `dns`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dhcp_server: Option<DhcpServer>,
}

/// systemd-networkd's built-in DHCP server: leases come from the interface's first
/// IPv4 subnet, starting `pool_offset` addresses above the network address.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DhcpServer {
    pub pool_offset: u32,
    pub pool_size: u32,
    pub lease_secs: u32,
}

/// `address/prefix`, with the prefix inside the family's range.
pub fn parse_cidr(text: &str) -> Result<(IpAddr, u8), String> {
    let bad = || format!("{text:?} is not an address like 192.168.1.1/24");
    let (ip, prefix) = text.split_once('/').ok_or_else(bad)?;
    let ip: IpAddr = ip.parse().map_err(|_| bad())?;
    let prefix: u8 = prefix.parse().map_err(|_| bad())?;
    let max = if ip.is_ipv4() { 32 } else { 128 };
    if prefix == 0 || prefix > max {
        return Err(format!("{text:?}: the prefix must be 1 to {max}"));
    }
    Ok((ip, prefix))
}

fn bits(ip: IpAddr) -> u128 {
    match ip {
        IpAddr::V4(v) => u128::from(u32::from(v)),
        IpAddr::V6(v) => u128::from(v),
    }
}

/// Whether `ip` is in the subnet of `net/prefix` (same family only).
fn in_subnet(ip: IpAddr, net: IpAddr, prefix: u8) -> bool {
    if ip.is_ipv4() != net.is_ipv4() {
        return false;
    }
    let width: u32 = if ip.is_ipv4() { 32 } else { 128 };
    let host = width - u32::from(prefix);
    (bits(ip) >> host) == (bits(net) >> host)
}

/// A kernel interface name that is safe to put in a file name and a `Name=` match:
/// no globs, no separators, nothing the kernel itself would refuse.
pub fn is_ifname(name: &str) -> bool {
    // Starting with a letter or digit keeps it from ever looking like a command-line option.
    (1..=15).contains(&name.len())
        && name != "lo"
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

impl NetworkConfig {
    pub fn validate(&self) -> Result<(), String> {
        if self.interfaces.len() > MAX_INTERFACES {
            return Err(format!("at most {MAX_INTERFACES} interfaces"));
        }
        let mut seen = BTreeSet::new();
        for i in &self.interfaces {
            i.validate()?;
            if !seen.insert(i.name.as_str()) {
                return Err(format!("interface {:?} is listed twice", i.name));
            }
        }
        Ok(())
    }
}

impl InterfaceConfig {
    pub fn validate(&self) -> Result<(), String> {
        let n = &self.name;
        if !is_ifname(n) {
            return Err(format!(
                "interface {n:?}: names are 1 to 15 letters, digits, '.', '_' or '-' (and not lo)"
            ));
        }
        if self.addresses.len() > MAX_ADDRESSES || self.dns.len() > MAX_DNS {
            return Err(format!(
                "interface {n}: at most {MAX_ADDRESSES} addresses and {MAX_DNS} DNS servers"
            ));
        }
        if !self.dhcp && self.addresses.is_empty() {
            return Err(format!(
                "interface {n}: needs DHCP or at least one static address"
            ));
        }
        let mut nets = Vec::new();
        for a in &self.addresses {
            let (ip, prefix) = parse_cidr(a).map_err(|e| format!("interface {n}: {e}"))?;
            if ip.is_unspecified() || ip.is_multicast() || ip.is_loopback() {
                return Err(format!("interface {n}: {a} is not a usable address"));
            }
            if nets.iter().any(|(x, _)| *x == ip) {
                return Err(format!("interface {n}: {ip} is listed twice"));
            }
            nets.push((ip, prefix));
        }
        if let Some(gw) = self.gateway {
            if nets.is_empty() {
                return Err(format!("interface {n}: a gateway needs a static address"));
            }
            if gw.is_unspecified() || gw.is_multicast() || gw.is_loopback() {
                return Err(format!("interface {n}: {gw} is not a usable gateway"));
            }
            if nets.iter().any(|(ip, _)| *ip == gw) {
                return Err(format!(
                    "interface {n}: the gateway is the interface's own address"
                ));
            }
            if !nets.iter().any(|(ip, p)| in_subnet(gw, *ip, *p)) {
                return Err(format!(
                    "interface {n}: the gateway {gw} is not on any of the interface's subnets"
                ));
            }
        }
        if let Some(mtu) = self.mtu
            && !(576..=9216).contains(&mtu)
        {
            return Err(format!("interface {n}: the MTU must be 576 to 9216"));
        }
        for d in &self.dns {
            if d.is_unspecified() || d.is_multicast() {
                return Err(format!("interface {n}: {d} is not a usable DNS server"));
            }
        }
        if let Some(s) = &self.dhcp_server {
            s.validate(n, &nets)?;
        }
        Ok(())
    }
}

impl DhcpServer {
    /// `nets` are the interface's static addresses; the pool comes from the first IPv4 one.
    fn validate(&self, n: &str, nets: &[(IpAddr, u8)]) -> Result<(), String> {
        let Some(&(_, prefix)) = nets.iter().find(|(ip, _)| ip.is_ipv4()) else {
            return Err(format!(
                "interface {n}: a DHCP server needs a static IPv4 address"
            ));
        };
        if prefix > 30 {
            return Err(format!(
                "interface {n}: the subnet /{prefix} is too small for a DHCP server"
            ));
        }
        // Host addresses are 1 .. 2^host-2 above the network address (the last is broadcast).
        let last = (1u64 << (32 - u32::from(prefix))) - 2;
        if self.pool_offset < 1
            || self.pool_size < 1
            || u64::from(self.pool_offset) + u64::from(self.pool_size) - 1 > last
        {
            return Err(format!(
                "interface {n}: the DHCP pool must fit inside the subnet (offset 1 or more, up to {last} addresses in all)"
            ));
        }
        if !(60..=604_800).contains(&self.lease_secs) {
            return Err(format!(
                "interface {n}: the lease time must be 60 seconds to 7 days"
            ));
        }
        Ok(())
    }
}

/// One line about how an interface gets its addresses, for plans and audit logs.
pub fn summary(i: &InterfaceConfig) -> String {
    let mut parts = Vec::new();
    if i.dhcp {
        parts.push("DHCP".to_owned());
    }
    if !i.addresses.is_empty() {
        parts.push(i.addresses.join(", "));
    }
    if let Some(gw) = i.gateway {
        parts.push(format!("gateway {gw}"));
    }
    if !i.dns.is_empty() {
        let dns: Vec<String> = i.dns.iter().map(ToString::to_string).collect();
        parts.push(format!("DNS {}", dns.join(", ")));
    }
    if let Some(mtu) = i.mtu {
        parts.push(format!("MTU {mtu}"));
    }
    if let Some(s) = &i.dhcp_server {
        parts.push(format!(
            "DHCP server ({} addresses from +{})",
            s.pool_size, s.pool_offset
        ));
    }
    parts.join("; ")
}

/// What changes when `want` replaces `have`, one human-readable line per interface.
/// The same wording for every network backend.
pub fn describe(have: &NetworkConfig, want: &NetworkConfig) -> Vec<String> {
    let mut lines = Vec::new();
    for i in &want.interfaces {
        match have.interfaces.iter().find(|h| h.name == i.name) {
            None => lines.push(format!("{}: set to {}", i.name, summary(i))),
            Some(h) if h != i => lines.push(format!("{}: change to {}", i.name, summary(i))),
            Some(_) => {}
        }
    }
    for h in &have.interfaces {
        if !want.interfaces.iter().any(|i| i.name == h.name) {
            lines.push(format!(
                "{}: no longer managed by Lanfold (the system's own configuration applies)",
                h.name
            ));
        }
    }
    lines
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn describe_names_each_changed_interface_once() {
        let cfg = |v: serde_json::Value| -> NetworkConfig {
            serde_json::from_value(serde_json::json!({ "interfaces": v })).unwrap()
        };
        let old = cfg(serde_json::json!([
            {"name": "eth1", "addresses": ["10.0.0.1/24"]},
            {"name": "gone", "dhcp": true}
        ]));
        let new = cfg(serde_json::json!([
            {"name": "eth1", "addresses": ["10.0.0.2/24"],
             "dhcp_server": {"pool_offset": 100, "pool_size": 50, "lease_secs": 3600}},
            {"name": "wan0", "dhcp": true, "dns": ["1.1.1.1"], "mtu": 1492}
        ]));
        assert_eq!(
            describe(&old, &new),
            [
                "eth1: change to 10.0.0.2/24; DHCP server (50 addresses from +100)",
                "wan0: set to DHCP; DNS 1.1.1.1; MTU 1492",
                "gone: no longer managed by Lanfold (the system's own configuration applies)"
            ]
        );
        assert!(describe(&new, &new).is_empty());
    }

    fn iface(json: serde_json::Value) -> InterfaceConfig {
        serde_json::from_value(json).unwrap()
    }

    fn lan() -> InterfaceConfig {
        iface(serde_json::json!({
            "name": "eth1", "addresses": ["192.168.1.1/24"], "gateway": "192.168.1.254",
            "dns": ["1.1.1.1", "2606:4700:4700::1111"], "mtu": 1500
        }))
    }

    #[test]
    fn a_normal_interface_is_valid() {
        assert_eq!(lan().validate(), Ok(()));
        assert_eq!(
            iface(serde_json::json!({"name": "wan0", "dhcp": true})).validate(),
            Ok(())
        );
        assert_eq!(NetworkConfig::default().validate(), Ok(()));
    }

    #[test]
    fn names_cannot_smuggle_anything_into_a_file() {
        for bad in [
            "",
            "lo",
            "a/b",
            "-h",
            ".hid",
            "eth0\nDHCP=no",
            "eth*",
            "a b",
            "0123456789abcdef",
            "é",
        ] {
            let mut i = lan();
            i.name = bad.into();
            assert!(i.validate().is_err(), "{bad:?} must be refused");
        }
    }

    #[test]
    fn the_dhcp_pool_must_fit_the_subnet() {
        let with = |offset: u32, size: u32, lease: u32| {
            let mut i = lan();
            i.dhcp_server = Some(DhcpServer {
                pool_offset: offset,
                pool_size: size,
                lease_secs: lease,
            });
            i.validate()
        };
        assert_eq!(with(100, 100, 3600), Ok(()));
        assert_eq!(with(1, 254, 60), Ok(())); // .1 to .254 of a /24: the edge that still fits
        for (o, s, l) in [
            (0, 10, 3600),
            (100, 0, 3600),
            (100, 156, 3600),
            (255, 1, 3600),
            (100, 10, 59),
            (100, 10, 604_801),
        ] {
            assert!(with(o, s, l).is_err(), "{o} {s} {l}");
        }
        let mut small = lan();
        small.addresses = vec!["192.168.1.1/31".into()];
        small.gateway = None;
        small.dhcp_server = Some(DhcpServer {
            pool_offset: 1,
            pool_size: 1,
            lease_secs: 3600,
        });
        assert!(small.validate().unwrap_err().contains("too small"));
        let mut v6 = lan();
        v6.addresses = vec!["fd00::1/64".into()];
        v6.gateway = None;
        v6.dhcp_server = small.dhcp_server.clone();
        assert!(v6.validate().unwrap_err().contains("static IPv4"));
    }

    #[test]
    fn it_needs_an_address_or_dhcp() {
        let i = iface(serde_json::json!({"name": "eth1"}));
        assert!(i.validate().unwrap_err().contains("DHCP or at least one"));
    }

    #[test]
    fn addresses_are_parsed() {
        for bad in [
            "192.168.1.1",
            "192.168.1.1/33",
            "192.168.1.1/0",
            "x/24",
            "::1/129",
            "0.0.0.0/8",
            "127.0.0.1/8",
            "224.0.0.1/24",
        ] {
            let mut i = lan();
            i.addresses = vec![bad.into()];
            i.gateway = None;
            assert!(i.validate().is_err(), "{bad:?} must be refused");
        }
        let mut dup = lan();
        dup.addresses = vec!["192.168.1.1/24".into(), "192.168.1.1/16".into()];
        assert!(dup.validate().unwrap_err().contains("twice"));
    }

    #[test]
    fn a_gateway_must_be_on_one_of_the_subnets() {
        let mut i = lan();
        i.gateway = Some("192.168.2.254".parse().unwrap());
        assert!(i.validate().unwrap_err().contains("not on any"));
        i.gateway = Some("192.168.1.1".parse().unwrap());
        assert!(i.validate().unwrap_err().contains("own address"));
        // An IPv6 gateway is checked against IPv6 subnets only.
        i.gateway = Some("fe80::1".parse().unwrap());
        assert!(i.validate().is_err());
        i.addresses.push("fe80::2/64".into());
        assert_eq!(i.validate(), Ok(()));
        let mut dhcp = iface(serde_json::json!({"name": "e", "dhcp": true}));
        dhcp.gateway = Some("10.0.0.1".parse().unwrap());
        assert!(dhcp.validate().unwrap_err().contains("static address"));
    }

    #[test]
    fn the_subnet_edges_are_exact() {
        let net: IpAddr = "10.0.0.1".parse().unwrap();
        assert!(in_subnet("10.0.0.254".parse().unwrap(), net, 24));
        assert!(!in_subnet("10.0.1.1".parse().unwrap(), net, 24));
        assert!(in_subnet("10.0.1.1".parse().unwrap(), net, 23));
        assert!(!in_subnet("::1".parse().unwrap(), net, 24));
    }

    #[test]
    fn mtu_and_dns_are_bounded() {
        let mut i = lan();
        i.mtu = Some(100);
        assert!(i.validate().is_err());
        i.mtu = Some(9216);
        assert_eq!(i.validate(), Ok(()));
        i.dns = vec!["0.0.0.0".parse().unwrap()];
        assert!(i.validate().is_err());
    }

    #[test]
    fn an_interface_is_listed_once() {
        let c = NetworkConfig {
            interfaces: vec![lan(), lan()],
        };
        assert!(c.validate().unwrap_err().contains("twice"));
    }

    #[test]
    fn stored_state_round_trips() {
        let c = NetworkConfig {
            interfaces: vec![lan()],
        };
        let back: NetworkConfig =
            serde_json::from_value(serde_json::to_value(&c).unwrap()).unwrap();
        assert_eq!(back, c);
    }
}
