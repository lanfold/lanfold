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
        Ok(())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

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
