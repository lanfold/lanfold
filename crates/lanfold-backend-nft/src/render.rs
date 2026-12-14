//! Turns a validated [`FirewallConfig`] into an nftables script.
//!
//! The script replaces `table inet lanfold` in one atomic transaction
//! (`add` + `delete` + definition), so there is never a moment with half a
//! ruleset. Only values that passed [`FirewallConfig::validate`] are
//! interpolated; interface names and labels are quoted.

use std::fmt::Write as _;

use lanfold_proto::firewall::{
    Family, FirewallConfig, NatAction, Policy, PortRange, Proto, TrafficRule, Zone, parse_addr,
    parse_cidr,
};

pub const TABLE: &str = "inet lanfold";

fn verdict(p: Policy) -> &'static str {
    match p {
        Policy::Accept => "accept",
        Policy::Reject => "reject",
        Policy::Drop => "drop",
    }
}

/// nftables chain policies are accept or drop; "reject" is a final rule.
fn chain_policy(p: Policy) -> &'static str {
    if p == Policy::Accept {
        "accept"
    } else {
        "drop"
    }
}

fn ifset(z: &Zone) -> Option<String> {
    if z.interfaces.is_empty() {
        return None;
    }
    let names: Vec<String> = z.interfaces.iter().map(|i| format!("\"{i}\"")).collect();
    Some(format!("{{ {} }}", names.join(", ")))
}

fn ports(p: &[PortRange]) -> String {
    let one = |r: &PortRange| {
        if r.from == r.to {
            r.from.to_string()
        } else {
            format!("{}-{}", r.from, r.to)
        }
    };
    match p {
        [r] => one(r),
        _ => format!("{{ {} }}", p.iter().map(one).collect::<Vec<_>>().join(", ")),
    }
}

fn l4(proto: Proto, family: Family) -> Option<&'static str> {
    match (proto, family) {
        (Proto::Any, _) => None,
        (Proto::Tcp, _) => Some("meta l4proto tcp"),
        (Proto::Udp, _) => Some("meta l4proto udp"),
        (Proto::Icmp, Family::V4) => Some("meta l4proto icmp"),
        (Proto::Icmp, Family::V6) => Some("meta l4proto ipv6-icmp"),
        (Proto::Icmp, Family::Any) => Some("meta l4proto { icmp, ipv6-icmp }"),
    }
}

fn addr_match(dir: &str, cidr: &str) -> Result<String, String> {
    let (fam, canon) = parse_cidr(cidr)?;
    Ok(match fam {
        Family::V6 => format!("ip6 {dir} {canon}"),
        _ => format!("ip {dir} {canon}"),
    })
}

enum Chain {
    Input,
    Forward,
}

/// One traffic rule as a statement, or `None` when it cannot match anything
/// (disabled, or it names a zone without interfaces).
fn traffic_rule(cfg: &FirewallConfig, r: &TrafficRule) -> Option<(Chain, String)> {
    if !r.enabled {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    if let Some(n) = &r.src_zone {
        parts.push(format!("iifname {}", ifset(cfg.zone(n)?)?));
    }
    if let Some(n) = &r.dst_zone {
        parts.push(format!("oifname {}", ifset(cfg.zone(n)?)?));
    }
    let has_addr = r.src.is_some() || r.dst.is_some();
    if r.family != Family::Any && !has_addr {
        parts.push(format!(
            "meta nfproto {}",
            if r.family == Family::V4 {
                "ipv4"
            } else {
                "ipv6"
            }
        ));
    }
    if let Some(s) = &r.src {
        parts.push(addr_match("saddr", s).ok()?);
    }
    if let Some(d) = &r.dst {
        parts.push(addr_match("daddr", d).ok()?);
    }
    match (r.proto, r.dst_ports.is_empty()) {
        (Proto::Tcp, false) => parts.push(format!("tcp dport {}", ports(&r.dst_ports))),
        (Proto::Udp, false) => parts.push(format!("udp dport {}", ports(&r.dst_ports))),
        (p, _) => parts.extend(l4(p, r.family).map(str::to_owned)),
    }
    parts.push(verdict(r.action).to_owned());
    parts.push(format!("comment \"{}\"", r.name));
    let chain = if r.dst_zone.is_some() {
        Chain::Forward
    } else {
        Chain::Input
    };
    Some((chain, parts.join(" ")))
}

fn chain_block(out: &mut String, name: &str, header: &str, lines: &[String]) {
    let _ = writeln!(out, "\tchain {name} {{");
    let _ = writeln!(out, "\t\t{header}");
    for l in lines {
        let _ = writeln!(out, "\t\t{l}");
    }
    let _ = writeln!(out, "\t}}");
}

/// The full nftables script for `cfg`. `cfg` must have passed `validate()`.
pub fn render(cfg: &FirewallConfig) -> String {
    let d = &cfg.defaults;

    // input: from a zone (or anywhere) to the router
    let mut input: Vec<String> = vec!["ct state established,related accept".into()];
    if d.drop_invalid {
        input.push("ct state invalid drop".into());
    }
    input.push("iifname \"lo\" accept".into());
    if d.syn_flood {
        input.push("tcp flags syn limit rate over 25/second burst 50 packets drop".into());
    }
    // forward: between zones
    let mut forward: Vec<String> = vec!["ct state established,related accept".into()];
    if d.drop_invalid {
        forward.push("ct state invalid drop".into());
    }
    let mut output: Vec<String> = vec![
        "ct state established,related accept".into(),
        "oifname \"lo\" accept".into(),
    ];

    let rules: Vec<(&TrafficRule, Chain, String)> = cfg
        .rules
        .iter()
        .filter_map(|r| traffic_rule(cfg, r).map(|(c, l)| (r, c, l)))
        .collect();
    // Rules for any source first, then each zone's own rules, then its policy.
    for (r, chain, line) in &rules {
        if r.src_zone.is_none() {
            match chain {
                Chain::Input => input.push(line.clone()),
                Chain::Forward => forward.push(line.clone()),
            }
        }
    }
    for z in &cfg.zones {
        let Some(set) = ifset(z) else { continue };
        for (r, chain, line) in &rules {
            if r.src_zone.as_deref() == Some(z.name.as_str()) {
                match chain {
                    Chain::Input => input.push(line.clone()),
                    Chain::Forward => forward.push(line.clone()),
                }
            }
        }
        input.push(format!("iifname {set} {}", verdict(z.input)));
        if z.output != Policy::Accept {
            output.push(format!("oifname {set} {}", verdict(z.output)));
        }
        // Between interfaces of the same zone.
        forward.push(format!(
            "iifname {set} oifname {set} {}",
            verdict(z.forward)
        ));
        for to in &z.forwardings {
            if let Some(dst) = cfg.zone(to).and_then(ifset) {
                forward.push(format!("iifname {set} oifname {dst} accept"));
            }
        }
    }
    if d.input == Policy::Reject {
        input.push("reject".into());
    }
    if d.forward == Policy::Reject {
        forward.push("reject".into());
    }
    if d.output == Policy::Reject {
        output.push("reject".into());
    }

    // NAT
    let mut prerouting: Vec<String> = Vec::new();
    for p in cfg.port_forwards.iter().filter(|p| p.enabled) {
        let (Some(from), Ok(to)) = (
            cfg.zone(&p.from_zone).and_then(ifset),
            parse_addr(&p.to_addr),
        ) else {
            continue;
        };
        let proto = if p.proto == Proto::Udp { "udp" } else { "tcp" };
        let (dnat, daddr) = match to {
            std::net::IpAddr::V4(a) => (
                format!("dnat ip to {a}:{}", p.to_port),
                format!("ip daddr {a}"),
            ),
            std::net::IpAddr::V6(a) => (
                format!("dnat ip6 to [{a}]:{}", p.to_port),
                format!("ip6 daddr {a}"),
            ),
        };
        prerouting.push(format!(
            "iifname {from} {proto} dport {} {dnat} comment \"{}\"",
            ports(&[p.ext_ports]),
            p.name
        ));
        forward.insert(
            if d.drop_invalid { 2 } else { 1 },
            format!(
                "{daddr} {proto} dport {} ct status dnat accept comment \"{}\"",
                p.to_port, p.name
            ),
        );
    }
    let mut postrouting: Vec<String> = Vec::new();
    for z in &cfg.zones {
        if let (true, Some(set)) = (z.masquerade, ifset(z)) {
            postrouting.push(format!(
                "oifname {set} masquerade comment \"zone {}\"",
                z.name
            ));
        }
    }
    for n in cfg.nat.iter().filter(|n| n.enabled) {
        let Some(set) = cfg.zone(&n.out_zone).and_then(ifset) else {
            continue;
        };
        let src = match &n.source {
            Some(s) => match addr_match("saddr", s) {
                Ok(m) => format!("{m} "),
                Err(_) => continue,
            },
            None => String::new(),
        };
        let action = match &n.action {
            NatAction::Masquerade => "masquerade".to_owned(),
            NatAction::Snat(a) => match parse_addr(a) {
                Ok(std::net::IpAddr::V4(a)) => format!("snat ip to {a}"),
                Ok(std::net::IpAddr::V6(a)) => format!("snat ip6 to {a}"),
                Err(_) => continue,
            },
        };
        postrouting.push(format!(
            "oifname {set} {src}{action} comment \"{}\"",
            n.name
        ));
    }
    let mss: Vec<String> = cfg
        .zones
        .iter()
        .filter(|z| z.mss_clamp)
        .filter_map(|z| {
            ifset(z).map(|s| format!("oifname {s} tcp flags syn tcp option maxseg size set rt mtu"))
        })
        .collect();

    let mut out = String::new();
    let _ = writeln!(
        out,
        "# Generated by Lanfold. Do not edit: it is replaced on every apply."
    );
    let _ = writeln!(out, "add table {TABLE}");
    let _ = writeln!(out, "delete table {TABLE}");
    let _ = writeln!(out, "table {TABLE} {{");
    chain_block(
        &mut out,
        "input",
        &format!(
            "type filter hook input priority filter; policy {};",
            chain_policy(d.input)
        ),
        &input,
    );
    chain_block(
        &mut out,
        "forward",
        &format!(
            "type filter hook forward priority filter; policy {};",
            chain_policy(d.forward)
        ),
        &forward,
    );
    chain_block(
        &mut out,
        "output",
        &format!(
            "type filter hook output priority filter; policy {};",
            chain_policy(d.output)
        ),
        &output,
    );
    if !prerouting.is_empty() {
        chain_block(
            &mut out,
            "prerouting",
            "type nat hook prerouting priority dstnat; policy accept;",
            &prerouting,
        );
    }
    if !postrouting.is_empty() {
        chain_block(
            &mut out,
            "postrouting",
            "type nat hook postrouting priority srcnat; policy accept;",
            &postrouting,
        );
    }
    if !mss.is_empty() {
        chain_block(
            &mut out,
            "mss_clamp",
            "type filter hook forward priority mangle; policy accept;",
            &mss,
        );
    }
    let _ = writeln!(out, "}}");
    for line in cfg
        .custom
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
    {
        let _ = writeln!(out, "{line}");
    }
    out
}

#[cfg(test)]
mod tests {
    use lanfold_proto::firewall::{NatRule, PortForward};

    use super::*;

    fn base() -> FirewallConfig {
        let zone = |name: &str, ifs: &[&str], input, fwd: &[&str], masq| Zone {
            id: format!("z-{name}"),
            name: name.into(),
            interfaces: ifs.iter().map(|s| (*s).to_owned()).collect(),
            input,
            output: Policy::Accept,
            forward: Policy::Reject,
            forwardings: fwd.iter().map(|s| (*s).to_owned()).collect(),
            masquerade: masq,
            mss_clamp: masq,
        };
        FirewallConfig {
            defaults: lanfold_proto::firewall::Defaults {
                syn_flood: true,
                drop_invalid: true,
                input: Policy::Reject,
                output: Policy::Accept,
                forward: Policy::Reject,
            },
            zones: vec![
                zone("lan", &["eth1"], Policy::Accept, &["wan"], false),
                zone("wan", &["eth0", "wwan0"], Policy::Reject, &[], true),
            ],
            rules: vec![],
            port_forwards: vec![],
            nat: vec![],
            custom: String::new(),
        }
    }

    fn rule(name: &str) -> TrafficRule {
        TrafficRule {
            id: format!("r-{name}"),
            name: name.into(),
            enabled: true,
            action: Policy::Accept,
            family: Family::Any,
            proto: Proto::Any,
            src_zone: None,
            dst_zone: None,
            src: None,
            dst: None,
            dst_ports: vec![],
        }
    }

    #[test]
    fn the_default_ruleset_is_pinned() {
        let c = base();
        c.validate().expect("valid");
        let expected = r#"# Generated by Lanfold. Do not edit: it is replaced on every apply.
add table inet lanfold
delete table inet lanfold
table inet lanfold {
	chain input {
		type filter hook input priority filter; policy drop;
		ct state established,related accept
		ct state invalid drop
		iifname "lo" accept
		tcp flags syn limit rate over 25/second burst 50 packets drop
		iifname { "eth1" } accept
		iifname { "eth0", "wwan0" } reject
		reject
	}
	chain forward {
		type filter hook forward priority filter; policy drop;
		ct state established,related accept
		ct state invalid drop
		iifname { "eth1" } oifname { "eth1" } reject
		iifname { "eth1" } oifname { "eth0", "wwan0" } accept
		iifname { "eth0", "wwan0" } oifname { "eth0", "wwan0" } reject
		reject
	}
	chain output {
		type filter hook output priority filter; policy accept;
		ct state established,related accept
		oifname "lo" accept
	}
	chain postrouting {
		type nat hook postrouting priority srcnat; policy accept;
		oifname { "eth0", "wwan0" } masquerade comment "zone wan"
	}
	chain mss_clamp {
		type filter hook forward priority mangle; policy accept;
		oifname { "eth0", "wwan0" } tcp flags syn tcp option maxseg size set rt mtu
	}
}
"#;
        assert_eq!(render(&c), expected);
    }

    #[test]
    fn rules_land_in_the_right_chain_and_zone_order() {
        let mut c = base();
        c.rules = vec![
            TrafficRule {
                src_zone: Some("lan".into()),
                proto: Proto::Tcp,
                dst_ports: vec![
                    PortRange::single(22),
                    PortRange {
                        from: 8000,
                        to: 8100,
                    },
                ],
                ..rule("ssh")
            },
            TrafficRule {
                src_zone: Some("wan".into()),
                proto: Proto::Icmp,
                ..rule("ping")
            },
            TrafficRule {
                src_zone: Some("lan".into()),
                dst_zone: Some("wan".into()),
                action: Policy::Drop,
                proto: Proto::Udp,
                dst_ports: vec![PortRange::single(53)],
                dst: Some("203.0.113.0/24".into()),
                ..rule("no-dns-out")
            },
            TrafficRule {
                family: Family::V6,
                proto: Proto::Icmp,
                ..rule("v6-icmp-anywhere")
            },
            TrafficRule {
                enabled: false,
                ..rule("off")
            },
            TrafficRule {
                src_zone: Some("lan".into()),
                src: Some("fd00::/8".into()),
                ..rule("ula")
            },
        ];
        c.validate().expect("valid");
        let s = render(&c);
        let input: Vec<&str> = s
            .lines()
            .skip_while(|l| !l.contains("chain input"))
            .take_while(|l| !l.contains("chain forward"))
            .collect();
        let text = input.join("\n");
        // Rules for any source come before zone rules; each zone's rules come before its policy.
        let pos = |needle: &str| {
            text.find(needle)
                .unwrap_or_else(|| panic!("missing {needle:?} in\n{text}"))
        };
        assert!(pos("v6-icmp-anywhere") < pos("tcp dport { 22, 8000-8100 }"));
        assert!(
            pos("tcp dport { 22, 8000-8100 } accept comment \"ssh\"")
                < pos("iifname { \"eth1\" } accept\n")
        );
        assert!(
            pos("meta l4proto { icmp, ipv6-icmp } accept comment \"ping\"")
                < pos("iifname { \"eth0\", \"wwan0\" } reject")
        );
        assert!(
            text.contains(
                "meta nfproto ipv6 meta l4proto ipv6-icmp accept comment \"v6-icmp-anywhere\""
            ),
            "{text}"
        );
        assert!(
            text.contains("iifname { \"eth1\" } ip6 saddr fd00::/8 accept comment \"ula\""),
            "{text}"
        );
        assert!(!text.contains("\"off\""), "disabled rules are left out");
        // The lan -> wan rule is a forward rule.
        let fwd: String = s
            .lines()
            .skip_while(|l| !l.contains("chain forward"))
            .take_while(|l| !l.contains("chain output"))
            .collect::<Vec<_>>()
            .join("\n");
        assert!(fwd.contains("iifname { \"eth1\" } oifname { \"eth0\", \"wwan0\" } ip daddr 203.0.113.0/24 udp dport 53 drop comment \"no-dns-out\""), "{fwd}");
        assert!(!text.contains("no-dns-out"));
    }

    #[test]
    fn port_forwards_and_nat() {
        let mut c = base();
        c.port_forwards = vec![
            PortForward {
                id: "p1".into(),
                name: "nas-web".into(),
                enabled: true,
                proto: Proto::Tcp,
                from_zone: "wan".into(),
                ext_ports: PortRange::single(8443),
                to_addr: "10.0.0.20".into(),
                to_port: 443,
            },
            PortForward {
                id: "p2".into(),
                name: "v6".into(),
                enabled: true,
                proto: Proto::Udp,
                from_zone: "wan".into(),
                ext_ports: PortRange {
                    from: 5000,
                    to: 5010,
                },
                to_addr: "fd00::5".into(),
                to_port: 5000,
            },
            PortForward {
                id: "p3".into(),
                name: "off".into(),
                enabled: false,
                proto: Proto::Tcp,
                from_zone: "wan".into(),
                ext_ports: PortRange::single(1),
                to_addr: "10.0.0.1".into(),
                to_port: 1,
            },
        ];
        c.nat = vec![
            NatRule {
                id: "n1".into(),
                name: "lan-snat".into(),
                enabled: true,
                out_zone: "wan".into(),
                source: Some("10.0.0.0/24".into()),
                action: NatAction::Snat("198.51.100.7".into()),
            },
            NatRule {
                id: "n2".into(),
                name: "all-masq".into(),
                enabled: true,
                out_zone: "wan".into(),
                source: None,
                action: NatAction::Masquerade,
            },
        ];
        c.validate().expect("valid");
        let s = render(&c);
        assert!(s.contains("iifname { \"eth0\", \"wwan0\" } tcp dport 8443 dnat ip to 10.0.0.20:443 comment \"nas-web\""), "{s}");
        assert!(
            s.contains("udp dport 5000-5010 dnat ip6 to [fd00::5]:5000 comment \"v6\""),
            "{s}"
        );
        assert!(
            s.contains(
                "ip daddr 10.0.0.20 tcp dport 443 ct status dnat accept comment \"nas-web\""
            ),
            "{s}"
        );
        assert!(!s.contains("\"off\""));
        assert!(s.contains("oifname { \"eth0\", \"wwan0\" } ip saddr 10.0.0.0/24 snat ip to 198.51.100.7 comment \"lan-snat\""), "{s}");
        assert!(
            s.contains("oifname { \"eth0\", \"wwan0\" } masquerade comment \"all-masq\""),
            "{s}"
        );
        // The dnat accept comes right after the established/invalid lines, before any reject.
        let fwd: Vec<&str> = s
            .lines()
            .skip_while(|l| !l.contains("chain forward"))
            .take_while(|l| !l.contains("chain output"))
            .collect();
        let dnat = fwd
            .iter()
            .position(|l| l.contains("ct status dnat accept"))
            .expect("dnat accept");
        let reject = fwd
            .iter()
            .position(|l| l.trim() == "reject")
            .expect("final reject");
        assert!(dnat < reject);
    }

    #[test]
    fn default_policies_map_to_chain_policy_and_final_rule() {
        let mut c = base();
        c.defaults.input = Policy::Accept;
        c.defaults.forward = Policy::Drop;
        c.defaults.output = Policy::Reject;
        let s = render(&c);
        assert!(s.contains("hook input priority filter; policy accept;"));
        assert!(s.contains("hook forward priority filter; policy drop;"));
        assert!(
            s.contains("hook output priority filter; policy drop;"),
            "reject is a drop policy plus a reject rule"
        );
        let out: Vec<&str> = s
            .lines()
            .skip_while(|l| !l.contains("chain output"))
            .take_while(|l| !l.starts_with('}'))
            .collect();
        assert!(out.iter().any(|l| l.trim() == "reject"), "{out:?}");
        assert!(
            !s.lines()
                .skip_while(|l| !l.contains("chain forward"))
                .take_while(|l| !l.contains("chain output"))
                .any(|l| l.trim() == "reject" && !l.contains("oifname"))
        );
    }

    #[test]
    fn zones_without_interfaces_and_rules_naming_them_are_skipped() {
        let mut c = base();
        c.zones.push(Zone {
            id: "z-guest".into(),
            name: "guest".into(),
            interfaces: vec![],
            input: Policy::Drop,
            output: Policy::Drop,
            forward: Policy::Drop,
            forwardings: vec!["wan".into()],
            masquerade: true,
            mss_clamp: true,
        });
        c.rules = vec![TrafficRule {
            src_zone: Some("guest".into()),
            ..rule("from-guest")
        }];
        c.validate().expect("valid");
        let s = render(&c);
        assert!(!s.contains("from-guest") && !s.contains("guest"), "{s}");
        assert_eq!(
            s,
            render(&{
                let mut d = c.clone();
                d.zones.pop();
                d.rules.clear();
                d
            }),
            "a zone with no interfaces changes nothing"
        );
    }

    #[test]
    fn custom_lines_follow_the_table_and_comments_are_dropped() {
        let mut c = base();
        c.custom = "# note\nadd rule inet lanfold input tcp dport 9100 drop\n\n  add set inet lanfold blocked { type ipv4_addr; }\n".into();
        c.validate().expect("valid");
        let s = render(&c);
        let tail: Vec<&str> = s.lines().skip_while(|l| *l != "}").collect();
        assert_eq!(
            tail,
            [
                "}",
                "add rule inet lanfold input tcp dport 9100 drop",
                "add set inet lanfold blocked { type ipv4_addr; }"
            ]
        );
    }

    #[test]
    fn rendering_is_deterministic_and_only_touches_our_table() {
        let mut c = base();
        c.rules = vec![rule("a")];
        assert_eq!(render(&c), render(&c.clone()));
        for line in render(&c).lines() {
            let l = line.trim();
            if l.starts_with("add ")
                || l.starts_with("delete ")
                || l.starts_with("flush ")
                || l.starts_with("table ")
            {
                assert!(l.contains("inet lanfold"), "{l}");
            }
        }
    }
}
