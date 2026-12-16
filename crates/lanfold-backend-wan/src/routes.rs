//! The pure part: which `ip route` commands give the wanted default routes.

use std::collections::BTreeSet;

use lanfold_proto::wan::{Mode, WanConfig};

/// Marks the routes Lanfold wrote (`ip route ... proto 99`), so it removes only those.
pub const PROTO: &str = "99";
/// High enough to lose to a DHCP default route (metric 100..), so a Lanfold route only
/// matters where Lanfold was asked to own the choice.
const BASE_METRIC: u32 = 10;

/// The `ip` argument lists that install the default routes for the WANs that are enabled
/// and in `up`. Failover: one route per WAN, the metric is its priority, so the kernel
/// takes the best live one. Load balance: one multipath route with a weight per next hop.
pub fn plan(c: &WanConfig, up: &BTreeSet<String>) -> Vec<Vec<String>> {
    let live: Vec<_> = c
        .wans
        .iter()
        .filter(|w| w.enabled && up.contains(&w.interface))
        .collect();
    let s = |v: &[&str]| v.iter().map(|x| (*x).to_owned()).collect::<Vec<_>>();
    match c.mode {
        Mode::Failover => live
            .iter()
            .map(|w| {
                let mut a = s(&["-4", "route", "replace", "default", "via"]);
                a.push(w.gateway.to_string());
                a.extend(s(&["dev"]));
                a.push(w.interface.clone());
                a.extend(s(&["proto", PROTO, "metric"]));
                a.push((BASE_METRIC + u32::from(w.priority)).to_string());
                a
            })
            .collect(),
        Mode::LoadBalance if live.is_empty() => Vec::new(),
        Mode::LoadBalance => {
            let mut a = s(&[
                "-4", "route", "replace", "default", "proto", PROTO, "metric",
            ]);
            a.push(BASE_METRIC.to_string());
            for w in live {
                a.extend(s(&["nexthop", "via"]));
                a.push(w.gateway.to_string());
                a.extend(s(&["dev"]));
                a.push(w.interface.clone());
                a.extend(s(&["weight"]));
                a.push(w.weight.to_string());
            }
            vec![a]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lanfold_proto::wan::Wan;
    use std::net::Ipv4Addr;

    fn cfg(mode: Mode) -> WanConfig {
        let w = |i: &str, g: u8, p: u8, wt: u8, on: bool| Wan {
            interface: i.into(),
            gateway: Ipv4Addr::new(10, 0, g, 1),
            priority: p,
            weight: wt,
            enabled: on,
        };
        WanConfig {
            mode,
            wans: vec![
                w("a", 0, 1, 70, true),
                w("b", 1, 2, 30, true),
                w("c", 2, 3, 10, false),
            ],
            ..Default::default()
        }
    }
    fn up(names: &[&str]) -> BTreeSet<String> {
        names.iter().map(|n| (*n).to_owned()).collect()
    }
    fn line(a: &[String]) -> String {
        a.join(" ")
    }

    #[test]
    fn failover_uses_priority_as_metric_and_skips_down_or_disabled() {
        let p = plan(&cfg(Mode::Failover), &up(&["a", "b", "c"]));
        assert_eq!(p.len(), 2, "c is disabled");
        assert_eq!(
            line(&p[0]),
            "-4 route replace default via 10.0.0.1 dev a proto 99 metric 11"
        );
        assert_eq!(
            line(&p[1]),
            "-4 route replace default via 10.0.1.1 dev b proto 99 metric 12"
        );
        let p = plan(&cfg(Mode::Failover), &up(&["b"]));
        assert_eq!(p.len(), 1);
        assert!(line(&p[0]).contains("dev b"));
        assert!(plan(&cfg(Mode::Failover), &up(&[])).is_empty());
    }

    #[test]
    fn load_balance_is_one_multipath_route_with_weights() {
        let p = plan(&cfg(Mode::LoadBalance), &up(&["a", "b"]));
        assert_eq!(p.len(), 1);
        assert_eq!(
            line(&p[0]),
            "-4 route replace default proto 99 metric 10 nexthop via 10.0.0.1 dev a weight 70 nexthop via 10.0.1.1 dev b weight 30"
        );
        let one = plan(&cfg(Mode::LoadBalance), &up(&["b"]));
        assert!(line(&one[0]).ends_with("dev b weight 30"));
        assert!(plan(&cfg(Mode::LoadBalance), &up(&[])).is_empty());
    }
}
