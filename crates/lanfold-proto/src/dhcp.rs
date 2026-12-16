//! DHCP and DNS for the LAN side: the desired state of the dnsmasq backend.
//! Structured and validated here, so a backend file never contains anything
//! that was not parsed into an address, a MAC or a DNS name first.

use std::collections::BTreeSet;
use std::net::{IpAddr, Ipv4Addr};

use serde::{Deserialize, Serialize};

use crate::network::is_ifname;

pub const MAX_SCOPES: usize = 16;
pub const MAX_STATIC_LEASES: usize = 512;
pub const MAX_RECORDS: usize = 512;
pub const MAX_FORWARDERS: usize = 8;
pub const MAX_HOSTS_FILES: usize = 8;
pub const MAX_CACHE_SIZE: u32 = 10_000;
pub const MAX_LEASES: u32 = 65_535;
/// dnsmasq will not hand out a lease shorter than this.
pub const MIN_LEASE_SECS: u32 = 120;
pub const MAX_LEASE_SECS: u32 = 366 * 24 * 3600;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DhcpConfig {
    /// One DHCP server (and DNS resolver) per LAN interface.
    #[serde(default)]
    pub scopes: Vec<Scope>,
    /// Fixed addresses by MAC. They apply on whichever scope's subnet contains them.
    #[serde(default)]
    pub static_leases: Vec<StaticLease>,
    /// Names only this LAN's resolver knows.
    #[serde(default)]
    pub records: Vec<DnsRecord>,
    #[serde(default)]
    pub dns: DnsSettings,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Scope {
    pub interface: String,
    /// The pool, inclusive. It must lie in the interface's own subnet (dnsmasq
    /// ignores a range that does not).
    pub start: Ipv4Addr,
    pub end: Ipv4Addr,
    pub lease_secs: u32,
    /// Announced as the default gateway; empty means the interface's own address.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub router: Option<Ipv4Addr>,
    /// Announced DNS servers; empty means this resolver.
    #[serde(default)]
    pub dns: Vec<Ipv4Addr>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StaticLease {
    /// `aa:bb:cc:dd:ee:ff`, lower case.
    pub mac: String,
    pub ip: Ipv4Addr,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    /// `None`: the lease never expires.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lease_secs: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DnsRecord {
    pub name: String,
    pub ip: IpAddr,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DnsSettings {
    /// Upstream resolvers. Empty: the ones in the system's `resolv.conf`.
    #[serde(default)]
    pub forwarders: Vec<IpAddr>,
    /// The LAN's own domain: hosts answer as `name.<domain>` and the domain is never
    /// forwarded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    /// Do not forward names without a dot.
    #[serde(default = "yes")]
    pub domain_needed: bool,
    /// Refuse upstream answers that point into the LAN (DNS rebinding).
    #[serde(default = "yes")]
    pub rebind_protection: bool,
    /// Where upstream resolvers are read from when `forwarders` is empty. `None`: the
    /// system's `/etc/resolv.conf`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolv_file: Option<String>,
    /// Further hosts files whose names this resolver answers.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hosts_files: Vec<String>,
    /// Log every DNS query to the journal.
    #[serde(default)]
    pub log_queries: bool,
    /// Hand out addresses in order from the start of the pool instead of by hash.
    #[serde(default)]
    pub sequential_ip: bool,
    /// At most this many leases at once. `None`: dnsmasq's own limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_leases: Option<u32>,
    /// DNS cache entries. `None`: dnsmasq's own default; 0 turns the cache off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_size: Option<u32>,
}

fn yes() -> bool {
    true
}

impl Default for DnsSettings {
    fn default() -> Self {
        Self {
            forwarders: Vec::new(),
            domain: None,
            domain_needed: true,
            rebind_protection: true,
            resolv_file: None,
            hosts_files: Vec::new(),
            log_queries: false,
            sequential_ip: false,
            max_leases: None,
            cache_size: None,
        }
    }
}

impl DhcpConfig {
    /// Nothing to serve: the backend stops its server.
    pub fn is_empty(&self) -> bool {
        self.scopes.is_empty()
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.scopes.len() > MAX_SCOPES {
            return Err(format!("at most {MAX_SCOPES} DHCP scopes"));
        }
        let mut seen = BTreeSet::new();
        for s in &self.scopes {
            s.validate()?;
            if !seen.insert(s.interface.as_str()) {
                return Err(format!("interface {} has two DHCP scopes", s.interface));
            }
        }
        if self.static_leases.len() > MAX_STATIC_LEASES {
            return Err(format!("at most {MAX_STATIC_LEASES} static leases"));
        }
        let (mut macs, mut ips, mut names) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
        for l in &self.static_leases {
            l.validate()?;
            if !macs.insert(l.mac.as_str()) {
                return Err(format!("{} has two static leases", l.mac));
            }
            if !ips.insert(l.ip) {
                return Err(format!("{} is leased to two machines", l.ip));
            }
            if let Some(h) = &l.hostname
                && !names.insert(h.as_str())
            {
                return Err(format!("the hostname {h} is used twice"));
            }
        }
        if self.records.len() > MAX_RECORDS {
            return Err(format!("at most {MAX_RECORDS} DNS records"));
        }
        for r in &self.records {
            if !is_dns_name(&r.name) {
                return Err(format!("{:?} is not a DNS name", r.name));
            }
        }
        self.dns.validate()
    }
}

impl Scope {
    fn validate(&self) -> Result<(), String> {
        let n = &self.interface;
        if !is_ifname(n) {
            return Err(format!("{n:?} is not an interface name"));
        }
        if u32::from(self.start) > u32::from(self.end) {
            return Err(format!("{n}: the pool starts after it ends"));
        }
        if !(MIN_LEASE_SECS..=MAX_LEASE_SECS).contains(&self.lease_secs) {
            return Err(format!(
                "{n}: a lease must last {MIN_LEASE_SECS} seconds to a year"
            ));
        }
        for ip in [self.start, self.end]
            .into_iter()
            .chain(self.router)
            .chain(self.dns.iter().copied())
        {
            if ip.is_unspecified() || ip.is_multicast() || ip.is_broadcast() || ip.is_loopback() {
                return Err(format!("{n}: {ip} is not usable"));
            }
        }
        if self.dns.len() > MAX_FORWARDERS {
            return Err(format!("{n}: at most {MAX_FORWARDERS} DNS servers"));
        }
        Ok(())
    }
}

impl StaticLease {
    fn validate(&self) -> Result<(), String> {
        if !is_mac(&self.mac) {
            return Err(format!(
                "{:?} is not a MAC like aa:bb:cc:dd:ee:ff",
                self.mac
            ));
        }
        if self.ip.is_unspecified() || self.ip.is_multicast() || self.ip.is_broadcast() {
            return Err(format!("{}: {} is not usable", self.mac, self.ip));
        }
        if let Some(h) = &self.hostname
            && !is_hostname(h)
        {
            return Err(format!("{h:?} is not a hostname"));
        }
        if let Some(s) = self.lease_secs
            && !(MIN_LEASE_SECS..=MAX_LEASE_SECS).contains(&s)
        {
            return Err(format!(
                "{}: a lease must last {MIN_LEASE_SECS} seconds to a year",
                self.mac
            ));
        }
        Ok(())
    }
}

impl DnsSettings {
    fn validate(&self) -> Result<(), String> {
        if self.forwarders.len() > MAX_FORWARDERS {
            return Err(format!("at most {MAX_FORWARDERS} forwarders"));
        }
        for f in &self.forwarders {
            if f.is_unspecified() || f.is_multicast() {
                return Err(format!("{f} is not a usable DNS server"));
            }
        }
        if let Some(d) = &self.domain
            && !is_dns_name(d)
        {
            return Err(format!("{d:?} is not a domain name"));
        }
        if let Some(f) = &self.resolv_file
            && !is_file_path(f)
        {
            return Err(format!("{f:?} is not a plain absolute file path"));
        }
        if self.hosts_files.len() > MAX_HOSTS_FILES {
            return Err(format!("at most {MAX_HOSTS_FILES} hosts files"));
        }
        if let Some(f) = self.hosts_files.iter().find(|f| !is_file_path(f)) {
            return Err(format!("{f:?} is not a plain absolute file path"));
        }
        if self
            .max_leases
            .is_some_and(|n| !(1..=MAX_LEASES).contains(&n))
        {
            return Err(format!("the lease limit must be 1 to {MAX_LEASES}"));
        }
        if self.cache_size.is_some_and(|n| n > MAX_CACHE_SIZE) {
            return Err(format!(
                "the DNS cache holds at most {MAX_CACHE_SIZE} entries"
            ));
        }
        Ok(())
    }
}

/// An absolute path made of letters, digits and `/ . _ + @ -`, with no `..`: it goes
/// into a config file line, so nothing that could end or split one.
pub fn is_file_path(s: &str) -> bool {
    s.starts_with('/')
        && s.len() <= 255
        && !s.ends_with('/')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/._+@-".contains(&b))
        && !s.split('/').any(|c| c == "..")
}

/// `aa:bb:cc:dd:ee:ff` in lower case, and not all zeros or the broadcast address.
pub fn is_mac(s: &str) -> bool {
    let parts: Vec<&str> = s.split(':').collect();
    parts.len() == 6
        && parts.iter().all(|p| {
            p.len() == 2
                && p.bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
        && s != "00:00:00:00:00:00"
        && s != "ff:ff:ff:ff:ff:ff"
}

fn label_ok(l: &str) -> bool {
    !l.is_empty()
        && l.len() <= 63
        && !l.starts_with('-')
        && !l.ends_with('-')
        && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// One label: what a machine calls itself.
pub fn is_hostname(s: &str) -> bool {
    label_ok(s)
}

/// Dotted labels (letters, digits, hyphens), at most 253 characters.
pub fn is_dns_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 253 && s.split('.').all(label_ok)
}

/// One line of dnsmasq's lease file, for the "active leases" list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Lease {
    /// Seconds since the epoch; `0` means the lease never expires.
    pub expires: u64,
    pub mac: String,
    pub ip: Ipv4Addr,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
}

/// The leases in `text`. A line that is not a lease is skipped; `*` as a hostname means none.
pub fn parse_leases(text: &str) -> Vec<Lease> {
    text.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            if f.len() < 4 {
                return None;
            }
            Some(Lease {
                expires: f[0].parse().ok()?,
                mac: f[1].to_ascii_lowercase(),
                ip: f[2].parse().ok()?,
                hostname: Some(f[3].to_owned()).filter(|h| h != "*"),
            })
        })
        .collect()
}

/// What changed, one line each, for the plan the user confirms.
pub fn describe(have: &DhcpConfig, want: &DhcpConfig) -> Vec<String> {
    let mut out = Vec::new();
    for s in &want.scopes {
        match have.scopes.iter().find(|h| h.interface == s.interface) {
            None => out.push(format!(
                "{}: DHCP server, {} to {}, leases of {}",
                s.interface,
                s.start,
                s.end,
                lease_text(s.lease_secs)
            )),
            Some(h) if h != s => out.push(format!("{}: change the DHCP server", s.interface)),
            _ => {}
        }
    }
    for h in &have.scopes {
        if !want.scopes.iter().any(|s| s.interface == h.interface) {
            out.push(format!("{}: stop the DHCP server", h.interface));
        }
    }
    let leases = |c: &DhcpConfig| {
        c.static_leases
            .iter()
            .map(|l| (l.mac.clone(), l.ip))
            .collect::<BTreeSet<_>>()
    };
    for (mac, ip) in leases(want).difference(&leases(have)) {
        out.push(format!("fix {ip} to {mac}"));
    }
    for (mac, ip) in leases(have).difference(&leases(want)) {
        out.push(format!("release the fixed {ip} of {mac}"));
    }
    let recs = |c: &DhcpConfig| {
        c.records
            .iter()
            .map(|r| format!("{} -> {}", r.name, r.ip))
            .collect::<BTreeSet<_>>()
    };
    for r in recs(want).difference(&recs(have)) {
        out.push(format!("DNS record {r}"));
    }
    for r in recs(have).difference(&recs(want)) {
        out.push(format!("remove DNS record {r}"));
    }
    if have.dns != want.dns {
        out.push("change the DNS settings".to_owned());
    }
    out
}

fn lease_text(secs: u32) -> String {
    match secs {
        s if s % 86400 == 0 => format!("{} d", s / 86400),
        s if s % 3600 == 0 => format!("{} h", s / 3600),
        s => format!("{s} s"),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use serde_json::json;

    use super::*;

    fn cfg(v: serde_json::Value) -> DhcpConfig {
        serde_json::from_value(v).unwrap()
    }

    fn scope() -> serde_json::Value {
        json!({"interface": "br-lan", "start": "10.0.0.100", "end": "10.0.0.249", "lease_secs": 3600})
    }

    #[test]
    fn a_plain_scope_is_valid_and_defaults_are_safe() {
        let c = cfg(json!({"scopes": [scope()]}));
        c.validate().unwrap();
        assert!(
            c.dns.domain_needed && c.dns.rebind_protection,
            "protective by default"
        );
        assert!(DhcpConfig::default().is_empty());
        assert!(!c.is_empty());
    }

    #[test]
    fn bad_input_is_named() {
        let bad = |v: serde_json::Value| cfg(v).validate().unwrap_err();
        let mut s = scope();
        s["end"] = json!("10.0.0.50");
        assert!(bad(json!({"scopes": [s]})).contains("starts after it ends"));
        let mut s = scope();
        s["lease_secs"] = json!(5);
        assert!(bad(json!({"scopes": [s]})).contains("a lease must last"));
        let mut s = scope();
        s["interface"] = json!("lan\nport=0");
        assert!(bad(json!({"scopes": [s]})).contains("not an interface name"));
        assert!(bad(json!({"scopes": [scope(), scope()]})).contains("two DHCP scopes"));
        let lease = |mac: &str, ip: &str| json!({"mac": mac, "ip": ip});
        assert!(
            bad(json!({"static_leases": [lease("AA:bb:cc:dd:ee:ff", "10.0.0.5")]}))
                .contains("not a MAC")
        );
        assert!(bad(json!({"static_leases": [lease("aa:bb:cc:dd:ee:ff", "10.0.0.5"), lease("aa:bb:cc:dd:ee:ff", "10.0.0.6")]}))
            .contains("two static leases"));
        assert!(bad(json!({"static_leases": [lease("aa:bb:cc:dd:ee:01", "10.0.0.5"), lease("aa:bb:cc:dd:ee:02", "10.0.0.5")]}))
            .contains("leased to two machines"));
        assert!(bad(json!({"static_leases": [{"mac": "aa:bb:cc:dd:ee:01", "ip": "10.0.0.5", "hostname": "a,b"}]}))
            .contains("not a hostname"));
        assert!(
            bad(json!({"records": [{"name": "x y", "ip": "10.0.0.1"}]})).contains("not a DNS name")
        );
        assert!(bad(json!({"dns": {"domain": "lan;x"}})).contains("not a domain name"));
    }

    #[test]
    fn names_cannot_smuggle_a_line_into_the_config() {
        for evil in [
            "a\nb",
            "a b",
            "a,b",
            "a/b",
            "a=b",
            "-a",
            "a-",
            "",
            &"x".repeat(64),
        ] {
            assert!(!is_hostname(evil), "{evil:?}");
        }
        assert!(is_dns_name("pi.lan") && is_dns_name("nas-1.home.arpa"));
        assert!(!is_dns_name("a..b") && !is_dns_name(".lan"));
    }

    #[test]
    fn describe_lists_what_changes() {
        let a = cfg(json!({"scopes": [scope()]}));
        let b = cfg(json!({
            "scopes": [scope()],
            "static_leases": [{"mac": "aa:bb:cc:dd:ee:01", "ip": "10.0.0.5"}],
            "records": [{"name": "pi.lan", "ip": "10.0.0.1"}]
        }));
        assert_eq!(
            describe(&a, &b),
            [
                "fix 10.0.0.5 to aa:bb:cc:dd:ee:01",
                "DNS record pi.lan -> 10.0.0.1"
            ]
        );
        assert_eq!(
            describe(&b, &a),
            [
                "release the fixed 10.0.0.5 of aa:bb:cc:dd:ee:01",
                "remove DNS record pi.lan -> 10.0.0.1"
            ]
        );
        assert_eq!(
            describe(&DhcpConfig::default(), &a),
            ["br-lan: DHCP server, 10.0.0.100 to 10.0.0.249, leases of 1 h"]
        );
        assert_eq!(
            describe(&a, &DhcpConfig::default()),
            ["br-lan: stop the DHCP server"]
        );
        assert!(describe(&a, &a).is_empty());
    }

    #[test]
    fn leases_are_read_and_junk_is_skipped() {
        let got = parse_leases(
            "1797500000 AA:BB:CC:DD:EE:01 10.0.0.57 iPhone 01:aa:bb\n\
             0 aa:bb:cc:dd:ee:02 10.0.0.10 * *\n\
             duid 00:01\n\
             x aa:bb:cc:dd:ee:03 10.0.0.9 h *\n\
             1 aa:bb:cc:dd:ee:04 not-an-ip h *\n",
        );
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].mac, "aa:bb:cc:dd:ee:01");
        assert_eq!(got[0].hostname.as_deref(), Some("iPhone"));
        assert_eq!((got[1].expires, got[1].hostname.clone()), (0, None));
    }

    #[test]
    fn file_paths_and_limits_are_checked() {
        for ok in [
            "/etc/hosts",
            "/tmp/resolv.conf.d/resolv.conf.auto",
            "/a/b_c-d+e@f",
        ] {
            assert!(is_file_path(ok), "{ok}");
        }
        for bad in [
            "hosts",
            "/etc/../shadow",
            "/etc/",
            "/a b",
            "/a\nb",
            "/a,b",
            "/a=b",
            "",
        ] {
            assert!(!is_file_path(bad), "{bad:?}");
        }
        let with = |d: serde_json::Value| cfg(json!({"scopes": [scope()], "dns": d})).validate();
        assert!(with(json!({"resolv_file": "/run/x.conf", "hosts_files": ["/etc/hosts"], "max_leases": 200, "cache_size": 0})).is_ok());
        assert!(with(json!({"resolv_file": "x.conf"})).is_err());
        assert!(with(json!({"hosts_files": ["/ok", "../bad"]})).is_err());
        assert!(with(json!({"max_leases": 0})).is_err());
        assert!(with(json!({"cache_size": 10001})).is_err());
    }
}
