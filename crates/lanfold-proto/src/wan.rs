//! Multi-WAN: the desired state of the route backend. Each WAN is an uplink with a gateway;
//! the backend keeps the default route on the ones that work, either one at a time in
//! priority order (failover) or spread over all of them by weight (load balance).

use std::collections::BTreeSet;
use std::net::Ipv4Addr;

use serde::{Deserialize, Serialize};

use crate::network::is_ifname;

pub const MAX_WANS: usize = 8;
pub const MAX_TARGETS: usize = 4;
pub const MAX_WEIGHT: u8 = 100;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// The working WAN with the lowest priority number carries everything.
    #[default]
    Failover,
    /// Every working WAN carries traffic, in proportion to its weight.
    LoadBalance,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Wan {
    pub interface: String,
    /// The next hop. Needed because the route is written by Lanfold, not learned from DHCP.
    pub gateway: Ipv4Addr,
    /// Lower is preferred (failover).
    pub priority: u8,
    /// Share of the traffic, 1..=100 (load balance).
    pub weight: u8,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HealthCheck {
    /// Addresses pinged through each WAN; a WAN is up when any answers.
    pub targets: Vec<Ipv4Addr>,
    pub interval_s: u32,
    /// Failed rounds in a row before a WAN counts as down.
    pub fail_count: u8,
    /// Good rounds in a row before a down WAN counts as up again.
    pub recover_count: u8,
}

impl Default for HealthCheck {
    fn default() -> Self {
        Self {
            targets: vec![Ipv4Addr::new(1, 1, 1, 1), Ipv4Addr::new(9, 9, 9, 9)],
            interval_s: 5,
            fail_count: 3,
            recover_count: 2,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WanConfig {
    #[serde(default)]
    pub mode: Mode,
    #[serde(default)]
    pub wans: Vec<Wan>,
    #[serde(default)]
    pub health: HealthCheck,
}

impl WanConfig {
    pub fn validate(&self) -> Result<(), String> {
        if self.wans.len() > MAX_WANS {
            return Err(format!("at most {MAX_WANS} WANs"));
        }
        let mut seen = BTreeSet::new();
        for w in &self.wans {
            if !is_ifname(&w.interface) {
                return Err(format!("{:?} is not an interface name", w.interface));
            }
            if !seen.insert(&w.interface) {
                return Err(format!("{} is listed twice", w.interface));
            }
            if w.gateway.is_unspecified()
                || w.gateway.is_broadcast()
                || w.gateway.is_multicast()
                || w.gateway.is_loopback()
            {
                return Err(format!(
                    "{}: {} cannot be a gateway",
                    w.interface, w.gateway
                ));
            }
            if !(1..=MAX_WEIGHT).contains(&w.weight) {
                return Err(format!(
                    "{}: the weight must be 1 to {MAX_WEIGHT}",
                    w.interface
                ));
            }
        }
        let h = &self.health;
        if h.targets.is_empty() || h.targets.len() > MAX_TARGETS {
            return Err(format!("1 to {MAX_TARGETS} health check targets"));
        }
        if h.targets
            .iter()
            .any(|t| t.is_unspecified() || t.is_loopback() || t.is_multicast() || t.is_broadcast())
        {
            return Err("a health check target must be a unicast address".into());
        }
        if !(2..=300).contains(&h.interval_s) {
            return Err("the check interval must be 2 to 300 seconds".into());
        }
        if !(1..=20).contains(&h.fail_count) || !(1..=20).contains(&h.recover_count) {
            return Err("fail and recover counts must be 1 to 20".into());
        }
        Ok(())
    }
}

/// What applying `want` over `have` changes, one line each.
pub fn describe(have: Option<&WanConfig>, want: &WanConfig) -> Vec<String> {
    let mut out = Vec::new();
    if have.map(|h| h.mode) != Some(want.mode) {
        out.push(match want.mode {
            Mode::Failover => "mode: failover".to_owned(),
            Mode::LoadBalance => "mode: load balance".to_owned(),
        });
    }
    for w in &want.wans {
        let old = have.and_then(|h| h.wans.iter().find(|x| x.interface == w.interface));
        if old != Some(w) {
            let state = if w.enabled { "" } else { " (disabled)" };
            out.push(format!(
                "{}: via {}, priority {}, weight {}{state}",
                w.interface, w.gateway, w.priority, w.weight
            ));
        }
    }
    for old in have.map_or(&[][..], |h| &h.wans[..]) {
        if !want.wans.iter().any(|w| w.interface == old.interface) {
            out.push(format!("{}: no longer a WAN", old.interface));
        }
    }
    if have.map(|h| &h.health) != Some(&want.health) {
        out.push("health check settings".to_owned());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wan(i: &str, g: [u8; 4], p: u8) -> Wan {
        Wan {
            interface: i.into(),
            gateway: Ipv4Addr::from(g),
            priority: p,
            weight: 50,
            enabled: true,
        }
    }

    #[test]
    fn validates() {
        let ok = WanConfig {
            wans: vec![wan("eth0", [10, 0, 0, 1], 1), wan("eth1", [10, 0, 1, 1], 2)],
            ..Default::default()
        };
        assert_eq!(ok.validate(), Ok(()));
        let mut dup = ok.clone();
        dup.wans[1].interface = "eth0".into();
        assert!(dup.validate().is_err_and(|e| e.contains("twice")));
        let mut gw = ok.clone();
        gw.wans[0].gateway = Ipv4Addr::UNSPECIFIED;
        assert!(gw.validate().is_err());
        let mut w = ok.clone();
        w.wans[0].weight = 0;
        assert!(w.validate().is_err());
        let mut t = ok;
        t.health.targets.clear();
        assert!(t.validate().is_err());
    }

    #[test]
    fn describes_changes_only() {
        let a = WanConfig {
            wans: vec![wan("eth0", [10, 0, 0, 1], 1)],
            ..Default::default()
        };
        assert!(describe(Some(&a), &a).is_empty());
        let mut b = a.clone();
        b.mode = Mode::LoadBalance;
        b.wans.push(wan("eth1", [10, 0, 1, 1], 2));
        let d = describe(Some(&a), &b);
        assert_eq!(d.len(), 2);
        assert!(d[1].starts_with("eth1: via 10.0.1.1"));
    }
}
