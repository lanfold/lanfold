//! `DhcpConfig` → dnsmasq's config file. Pure, so it is tested without dnsmasq.
//! Every value is parsed (an address, a MAC, a DNS name, an interface name) before it
//! gets here, so no value can start a new line or option.

use std::fmt::Write;
use std::path::Path;

use lanfold_proto::dhcp::DhcpConfig;

pub const MARKER: &str = "# Managed by Lanfold. Changes made here are overwritten.";

pub fn render(c: &DhcpConfig, lease_file: &Path) -> String {
    let mut o = String::new();
    let mut line = |s: String| {
        o.push_str(&s);
        o.push('\n');
    };
    line(MARKER.to_owned());
    // The unit runs dnsmasq in the foreground; a pid file would clash with the distro's.
    line("keep-in-foreground".into());
    line("pid-file=".into());
    // Only the LAN interfaces, never the loopback: the system resolver's stub listens there.
    line("bind-interfaces".into());
    line("except-interface=lo".into());
    line(format!("dhcp-leasefile={}", lease_file.display()));
    line("dhcp-authoritative".into());
    if c.dns.domain_needed {
        line("domain-needed".into());
    }
    line("bogus-priv".into());
    if c.dns.rebind_protection {
        line("stop-dns-rebind".into());
        line("rebind-localhost-ok".into());
    }
    if !c.dns.forwarders.is_empty() {
        line("no-resolv".into());
        for f in &c.dns.forwarders {
            line(format!("server={f}"));
        }
    } else if let Some(f) = &c.dns.resolv_file {
        line(format!("resolv-file={f}"));
    }
    for f in &c.dns.hosts_files {
        line(format!("addn-hosts={f}"));
    }
    if c.dns.log_queries {
        line("log-queries".into());
    }
    if let Some(n) = c.dns.cache_size {
        line(format!("cache-size={n}"));
    }
    if c.dns.sequential_ip {
        line("dhcp-sequential-ip".into());
    }
    if let Some(n) = c.dns.max_leases {
        line(format!("dhcp-lease-max={n}"));
    }
    if let Some(d) = &c.dns.domain {
        line(format!("domain={d}"));
        line(format!("local=/{d}/"));
        line("expand-hosts".into());
    }
    for (i, s) in c.scopes.iter().enumerate() {
        // One tag per scope carries its options: the range finds its interface by subnet.
        line(format!("interface={}", s.interface));
        line(format!(
            "dhcp-range=set:s{i},{},{},{}",
            s.start, s.end, s.lease_secs
        ));
        if let Some(r) = s.router {
            line(format!("dhcp-option=tag:s{i},option:router,{r}"));
        }
        if !s.dns.is_empty() {
            let list: Vec<String> = s.dns.iter().map(ToString::to_string).collect();
            line(format!(
                "dhcp-option=tag:s{i},option:dns-server,{}",
                list.join(",")
            ));
        }
    }
    for l in &c.static_leases {
        let mut v = format!("dhcp-host={},{}", l.mac, l.ip);
        if let Some(h) = &l.hostname {
            let _ = write!(v, ",{h}");
        }
        let _ = match l.lease_secs {
            Some(s) => write!(v, ",{s}"),
            None => write!(v, ",infinite"),
        };
        line(v);
    }
    for r in &c.records {
        line(format!("host-record={},{}", r.name, r.ip));
    }
    o
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_full_config_renders_exactly() {
        let c: DhcpConfig = serde_json::from_value(json!({
            "scopes": [{"interface": "br-lan", "start": "10.0.0.100", "end": "10.0.0.249",
                        "lease_secs": 3600, "router": "10.0.0.1", "dns": ["10.0.0.1", "1.1.1.1"]}],
            "static_leases": [
                {"mac": "aa:bb:cc:dd:ee:01", "ip": "10.0.0.10", "hostname": "nas"},
                {"mac": "aa:bb:cc:dd:ee:02", "ip": "10.0.0.11", "lease_secs": 43200}],
            "records": [{"name": "pi.lan", "ip": "10.0.0.1"}, {"name": "ads.example.com", "ip": "0.0.0.0"}],
            "dns": {"forwarders": ["9.9.9.9", "2620:fe::fe"], "domain": "lan"}
        }))
        .unwrap();
        c.validate().unwrap();
        assert_eq!(
            render(&c, Path::new("/var/lib/lanfold/dnsmasq.leases")),
            "# Managed by Lanfold. Changes made here are overwritten.
keep-in-foreground
pid-file=
bind-interfaces
except-interface=lo
dhcp-leasefile=/var/lib/lanfold/dnsmasq.leases
dhcp-authoritative
domain-needed
bogus-priv
stop-dns-rebind
rebind-localhost-ok
no-resolv
server=9.9.9.9
server=2620:fe::fe
domain=lan
local=/lan/
expand-hosts
interface=br-lan
dhcp-range=set:s0,10.0.0.100,10.0.0.249,3600
dhcp-option=tag:s0,option:router,10.0.0.1
dhcp-option=tag:s0,option:dns-server,10.0.0.1,1.1.1.1
dhcp-host=aa:bb:cc:dd:ee:01,10.0.0.10,nas,infinite
dhcp-host=aa:bb:cc:dd:ee:02,10.0.0.11,43200
host-record=pi.lan,10.0.0.1
host-record=ads.example.com,0.0.0.0
"
        );
    }

    #[test]
    fn protections_follow_the_settings_and_the_defaults_are_on() {
        let on = render(&DhcpConfig::default(), Path::new("/l"));
        assert!(on.contains("domain-needed") && on.contains("stop-dns-rebind"));
        assert!(
            !on.contains("no-resolv"),
            "the system's resolvers are used by default"
        );
        let c: DhcpConfig = serde_json::from_value(
            json!({"dns": {"domain_needed": false, "rebind_protection": false}}),
        )
        .unwrap();
        let off = render(&c, Path::new("/l"));
        assert!(!off.contains("domain-needed") && !off.contains("stop-dns-rebind"));
    }

    #[test]
    fn resolver_sources_and_advanced_options_are_rendered() {
        let c: DhcpConfig = serde_json::from_value(json!({
            "scopes": [{"interface": "br-lan", "start": "10.0.0.100", "end": "10.0.0.200", "lease_secs": 3600}],
            "dns": {"resolv_file": "/run/up.conf", "hosts_files": ["/etc/hosts.lan"],
                    "log_queries": true, "sequential_ip": true, "max_leases": 150, "cache_size": 0}
        }))
        .unwrap();
        let out = render(&c, Path::new("/l"));
        for want in [
            "resolv-file=/run/up.conf",
            "addn-hosts=/etc/hosts.lan",
            "log-queries",
            "cache-size=0",
            "dhcp-sequential-ip",
            "dhcp-lease-max=150",
        ] {
            assert!(out.lines().any(|l| l == want), "{want}\n{out}");
        }
        // Forwarders replace the resolv file; they do not add to it.
        let mut c2 = c.clone();
        c2.dns.forwarders = vec!["9.9.9.9".parse().unwrap()];
        let out = render(&c2, Path::new("/l"));
        assert!(
            out.contains("no-resolv") && !out.contains("resolv-file="),
            "{out}"
        );
    }
}
