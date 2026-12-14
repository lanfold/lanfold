//! The firewall's desired state: structured, so it can be validated and turned
//! into nftables rules without parsing display text.
//!
//! Everything that ends up inside a ruleset is checked here: names are
//! restricted to safe characters, addresses and ports are parsed, and the free
//! "custom rules" text may only add to Lanfold's own table.

use std::collections::BTreeSet;
use std::net::IpAddr;

use serde::{Deserialize, Serialize};

pub const MAX_ZONES: usize = 16;
pub const MAX_ITEMS: usize = 500;
pub const MAX_CUSTOM_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Policy {
    Accept,
    Reject,
    Drop,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Family {
    #[default]
    Any,
    V4,
    V6,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Proto {
    #[default]
    Any,
    Tcp,
    Udp,
    /// ICMP and ICMPv6.
    Icmp,
}

/// `80` or `8000-8100`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PortRange {
    pub from: u16,
    pub to: u16,
}

impl PortRange {
    pub fn single(p: u16) -> Self {
        Self { from: p, to: p }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Defaults {
    pub syn_flood: bool,
    pub drop_invalid: bool,
    /// Traffic to the router from a zone with no zone policy of its own.
    pub input: Policy,
    pub output: Policy,
    pub forward: Policy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Zone {
    pub id: String,
    /// Lowercase name used by rules: `lan`, `wan`, `guest`...
    pub name: String,
    pub interfaces: Vec<String>,
    /// To the router.
    pub input: Policy,
    /// From the router.
    pub output: Policy,
    /// Between interfaces of this same zone.
    pub forward: Policy,
    /// Names of zones this zone may send traffic to.
    pub forwardings: Vec<String>,
    pub masquerade: bool,
    pub mss_clamp: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrafficRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub action: Policy,
    #[serde(default)]
    pub family: Family,
    #[serde(default)]
    pub proto: Proto,
    /// `None` = from any zone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src_zone: Option<String>,
    /// `None` = to the router itself (the input chain).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dst_zone: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dst: Option<String>,
    #[serde(default)]
    pub dst_ports: Vec<PortRange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PortForward {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub proto: Proto,
    pub from_zone: String,
    pub ext_ports: PortRange,
    pub to_addr: String,
    pub to_port: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NatAction {
    Masquerade,
    /// Source-NAT to this address.
    Snat(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NatRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub out_zone: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    pub action: NatAction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FirewallConfig {
    pub defaults: Defaults,
    pub zones: Vec<Zone>,
    #[serde(default)]
    pub rules: Vec<TrafficRule>,
    #[serde(default)]
    pub port_forwards: Vec<PortForward>,
    #[serde(default)]
    pub nat: Vec<NatRule>,
    /// Extra statements for Lanfold's own table (see [`validate_custom`]).
    #[serde(default)]
    pub custom: String,
}

// ───────────────────────── validation ─────────────────────────

fn is_id(s: &str) -> bool {
    let mut b = s.bytes();
    matches!(b.next(), Some(c) if c.is_ascii_lowercase())
        && s.len() <= 16
        && b.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-')
}

/// Linux interface names are at most 15 bytes; refuse anything that would need quoting care.
fn is_ifname(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 15
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.:-".contains(&c))
}

/// Names end up in nftables comments: printable ASCII without quotes or backslashes.
fn is_label(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|c| (0x20..0x7f).contains(&c) && c != b'"' && c != b'\\')
}

/// `10.0.0.0/24`, `fd00::/8` or a bare address. Returns the family and a
/// canonical `addr/prefix` string.
pub fn parse_cidr(s: &str) -> Result<(Family, String), String> {
    let (addr, prefix) = match s.split_once('/') {
        Some((a, p)) => (a, Some(p)),
        None => (s, None),
    };
    let ip: IpAddr = addr
        .parse()
        .map_err(|_| format!("{s:?} is not an IP address or network"))?;
    let max = if ip.is_ipv4() { 32 } else { 128 };
    let prefix = match prefix {
        Some(p) => p
            .parse::<u8>()
            .ok()
            .filter(|p| *p <= max)
            .ok_or_else(|| format!("{s:?} has an invalid prefix length"))?,
        None => max,
    };
    let family = if ip.is_ipv4() { Family::V4 } else { Family::V6 };
    Ok((family, format!("{ip}/{prefix}")))
}

pub fn parse_addr(s: &str) -> Result<IpAddr, String> {
    s.parse().map_err(|_| format!("{s:?} is not an IP address"))
}

fn check_ports(ports: &[PortRange], what: &str) -> Result<(), String> {
    if ports.len() > 32 {
        return Err(format!("{what}: at most 32 port ranges"));
    }
    for p in ports {
        if p.from == 0 || p.to < p.from {
            return Err(format!("{what}: invalid port range {}-{}", p.from, p.to));
        }
    }
    Ok(())
}

/// Custom statements may only extend Lanfold's own table: one statement per
/// line, starting with `add rule|set|map|element inet lanfold`. A `;` is only
/// allowed inside braces (`{ type ipv4_addr; }`), because outside them it would
/// start a second command; braces must balance and `\` continuations are refused.
/// Comments and blank lines are fine.
pub fn validate_custom(text: &str) -> Result<(), String> {
    if text.len() > MAX_CUSTOM_BYTES {
        return Err(format!(
            "custom rules are limited to {MAX_CUSTOM_BYTES} bytes"
        ));
    }
    const ALLOWED: &[&str] = &[
        "add rule inet lanfold ",
        "add set inet lanfold ",
        "add map inet lanfold ",
        "add element inet lanfold ",
    ];
    for (n, line) in text.lines().enumerate() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        if l.contains('\\') || l.contains('\0') {
            return Err(format!("custom rules line {}: '\\' is not allowed", n + 1));
        }
        // A ';' outside braces would start a second command; braces must balance.
        let mut depth = 0i32;
        for c in l.chars() {
            match c {
                '{' => depth += 1,
                '}' => depth -= 1,
                ';' if depth <= 0 => {
                    return Err(format!(
                        "custom rules line {}: ';' is only allowed inside braces",
                        n + 1
                    ));
                }
                _ => {}
            }
            if depth < 0 {
                return Err(format!("custom rules line {}: unbalanced braces", n + 1));
            }
        }
        if depth != 0 {
            return Err(format!("custom rules line {}: unbalanced braces", n + 1));
        }
        if !ALLOWED.iter().any(|p| l.starts_with(p)) {
            return Err(format!(
                "custom rules line {}: only statements for `inet lanfold` are allowed (add rule/set/map/element inet lanfold ...)",
                n + 1
            ));
        }
    }
    Ok(())
}

impl FirewallConfig {
    pub fn zone(&self, name: &str) -> Option<&Zone> {
        self.zones.iter().find(|z| z.name == name)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.zones.len() > MAX_ZONES {
            return Err(format!("at most {MAX_ZONES} zones"));
        }
        if self.rules.len() > MAX_ITEMS
            || self.port_forwards.len() > MAX_ITEMS
            || self.nat.len() > MAX_ITEMS
        {
            return Err(format!("at most {MAX_ITEMS} rules of each kind"));
        }
        let mut names = BTreeSet::new();
        let mut ifaces = BTreeSet::new();
        for z in &self.zones {
            if !is_id(&z.id) || !is_id(&z.name) {
                return Err(format!(
                    "zone {:?}: ids and names are lowercase letters, digits, '_' and '-' (max 16)",
                    z.name
                ));
            }
            if !names.insert(z.name.as_str()) {
                return Err(format!("zone {:?} is defined twice", z.name));
            }
            if z.interfaces.len() > 64 {
                return Err(format!("zone {:?}: too many interfaces", z.name));
            }
            for i in &z.interfaces {
                if !is_ifname(i) {
                    return Err(format!(
                        "zone {:?}: {i:?} is not a valid interface name",
                        z.name
                    ));
                }
                if !ifaces.insert(i.as_str()) {
                    return Err(format!("interface {i:?} is in more than one zone"));
                }
            }
        }
        for z in &self.zones {
            for f in &z.forwardings {
                if !names.contains(f.as_str()) {
                    return Err(format!("zone {:?} forwards to unknown zone {f:?}", z.name));
                }
            }
        }
        let known = |z: &Option<String>, what: &str| -> Result<(), String> {
            match z {
                Some(n) if !names.contains(n.as_str()) => {
                    Err(format!("{what}: unknown zone {n:?}"))
                }
                _ => Ok(()),
            }
        };
        let mut seen = BTreeSet::new();
        for r in &self.rules {
            let what = format!("rule {:?}", r.name);
            if !is_label(&r.name)
                || !seen.insert(("r", r.id.as_str()))
                || r.id.is_empty()
                || r.id.len() > 64
            {
                return Err(format!(
                    "{what}: needs a unique id and a name of printable characters without quotes"
                ));
            }
            known(&r.src_zone, &what)?;
            known(&r.dst_zone, &what)?;
            for (label, addr) in [("source", &r.src), ("destination", &r.dst)] {
                if let Some(a) = addr {
                    let (fam, _) = parse_cidr(a).map_err(|e| format!("{what}: {label}: {e}"))?;
                    if r.family != Family::Any && r.family != fam {
                        return Err(format!(
                            "{what}: {label} {a} does not match the address family"
                        ));
                    }
                }
            }
            if !r.dst_ports.is_empty() && !matches!(r.proto, Proto::Tcp | Proto::Udp) {
                return Err(format!("{what}: ports need protocol tcp or udp"));
            }
            check_ports(&r.dst_ports, &what)?;
        }
        for p in &self.port_forwards {
            let what = format!("port forward {:?}", p.name);
            if !is_label(&p.name)
                || !seen.insert(("p", p.id.as_str()))
                || p.id.is_empty()
                || p.id.len() > 64
            {
                return Err(format!("{what}: needs a unique id and a plain name"));
            }
            if !matches!(p.proto, Proto::Tcp | Proto::Udp) {
                return Err(format!("{what}: protocol must be tcp or udp"));
            }
            if !names.contains(p.from_zone.as_str()) {
                return Err(format!("{what}: unknown zone {:?}", p.from_zone));
            }
            parse_addr(&p.to_addr).map_err(|e| format!("{what}: {e}"))?;
            if p.to_port == 0 {
                return Err(format!("{what}: target port must not be 0"));
            }
            check_ports(&[p.ext_ports], &what)?;
        }
        for n in &self.nat {
            let what = format!("NAT rule {:?}", n.name);
            if !is_label(&n.name)
                || !seen.insert(("n", n.id.as_str()))
                || n.id.is_empty()
                || n.id.len() > 64
            {
                return Err(format!("{what}: needs a unique id and a plain name"));
            }
            if !names.contains(n.out_zone.as_str()) {
                return Err(format!("{what}: unknown zone {:?}", n.out_zone));
            }
            if let Some(s) = &n.source {
                parse_cidr(s).map_err(|e| format!("{what}: {e}"))?;
            }
            if let NatAction::Snat(a) = &n.action {
                parse_addr(a).map_err(|e| format!("{what}: {e}"))?;
            }
        }
        validate_custom(&self.custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(crate) fn sample() -> FirewallConfig {
        FirewallConfig {
            defaults: Defaults {
                syn_flood: true,
                drop_invalid: true,
                input: Policy::Reject,
                output: Policy::Accept,
                forward: Policy::Reject,
            },
            zones: vec![
                Zone {
                    id: "z-lan".into(),
                    name: "lan".into(),
                    interfaces: vec!["eth1".into()],
                    input: Policy::Accept,
                    output: Policy::Accept,
                    forward: Policy::Accept,
                    forwardings: vec!["wan".into()],
                    masquerade: false,
                    mss_clamp: false,
                },
                Zone {
                    id: "z-wan".into(),
                    name: "wan".into(),
                    interfaces: vec!["eth0".into()],
                    input: Policy::Reject,
                    output: Policy::Accept,
                    forward: Policy::Reject,
                    forwardings: vec![],
                    masquerade: true,
                    mss_clamp: true,
                },
            ],
            rules: vec![TrafficRule {
                id: "r-ssh".into(),
                name: "Allow-SSH-from-LAN".into(),
                enabled: true,
                action: Policy::Accept,
                family: Family::Any,
                proto: Proto::Tcp,
                src_zone: Some("lan".into()),
                dst_zone: None,
                src: None,
                dst: None,
                dst_ports: vec![PortRange::single(22)],
            }],
            port_forwards: vec![],
            nat: vec![],
            custom: String::new(),
        }
    }

    #[test]
    fn the_sample_is_valid_and_round_trips_through_json() {
        let c = sample();
        c.validate().expect("valid");
        let back: FirewallConfig =
            serde_json::from_value(serde_json::to_value(&c).expect("to")).expect("from");
        assert_eq!(back, c);
    }

    #[test]
    fn cidr_parsing() {
        assert_eq!(
            parse_cidr("10.0.0.0/24").expect("ok"),
            (Family::V4, "10.0.0.0/24".into())
        );
        assert_eq!(
            parse_cidr("10.0.0.5").expect("ok"),
            (Family::V4, "10.0.0.5/32".into())
        );
        assert_eq!(
            parse_cidr("fd00::1").expect("ok"),
            (Family::V6, "fd00::1/128".into())
        );
        for bad in [
            "",
            "10.0.0.0/33",
            "fd00::/129",
            "10.0.0.0/x",
            "300.1.1.1",
            "a b",
            "10.0.0.0/24; drop",
        ] {
            assert!(parse_cidr(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn custom_rules_can_only_extend_our_table() {
        validate_custom("# comment\n\nadd rule inet lanfold input tcp dport 9100 drop\n")
            .expect("fine");
        validate_custom("add set inet lanfold blocked { type ipv4_addr; flags interval; }")
            .expect("set syntax uses ';' inside braces");
        for bad in [
            "delete table ip filter",
            "flush ruleset",
            "add rule ip filter input drop",
            "add rule inet other input drop",
            "add rule inet lanfold input drop; flush ruleset",
            "add set inet lanfold s { type ipv4_addr; }; flush ruleset",
            "add rule inet lanfold input drop } ; flush ruleset {",
            "add set inet lanfold s { type ipv4_addr;",
            "add rule inet lanfold input drop \\\nflush ruleset",
            "include \"/etc/nftables.conf\"",
            "  add table inet lanfold",
        ] {
            assert!(validate_custom(bad).is_err(), "{bad}");
        }
        assert!(validate_custom(&"x".repeat(MAX_CUSTOM_BYTES + 1)).is_err());
    }

    #[test]
    fn rejects_unsafe_or_inconsistent_configs() {
        let bad = |f: fn(&mut FirewallConfig)| {
            let mut c = sample();
            f(&mut c);
            assert!(c.validate().is_err(), "{c:?}");
        };
        bad(|c| c.zones[0].name = "LAN".into());
        bad(|c| c.zones[0].name = "wan".into()); // duplicate
        bad(|c| c.zones[0].interfaces = vec!["eth0".into()]); // in two zones
        bad(|c| c.zones[0].interfaces = vec!["eth\"1".into()]);
        bad(|c| c.zones[0].interfaces = vec!["a-very-long-interface".into()]);
        bad(|c| c.zones[0].forwardings = vec!["nowhere".into()]);
        bad(|c| c.rules[0].src_zone = Some("nowhere".into()));
        bad(|c| c.rules[0].name = "evil\" drop".into());
        bad(|c| c.rules[0].dst_ports = vec![PortRange { from: 0, to: 5 }]);
        bad(|c| c.rules[0].dst_ports = vec![PortRange { from: 9, to: 5 }]);
        bad(|c| c.rules[0].proto = Proto::Any); // ports without a protocol
        bad(|c| c.rules[0].src = Some("10.0.0.0/99".into()));
        bad(|c| {
            c.rules[0].family = Family::V6;
            c.rules[0].src = Some("10.0.0.0/8".into());
        });
        bad(|c| c.custom = "delete table inet lanfold".into());
        bad(|c| c.rules.push(c.rules[0].clone())); // duplicate id
        bad(|c| {
            c.port_forwards.push(PortForward {
                id: "p".into(),
                name: "x".into(),
                enabled: true,
                proto: Proto::Icmp,
                from_zone: "wan".into(),
                ext_ports: PortRange::single(80),
                to_addr: "10.0.0.2".into(),
                to_port: 80,
            });
        });
        bad(|c| {
            c.nat.push(NatRule {
                id: "n".into(),
                name: "x".into(),
                enabled: true,
                out_zone: "wan".into(),
                source: None,
                action: NatAction::Snat("not-an-ip".into()),
            });
        });
    }
}
