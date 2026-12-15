//! `InterfaceConfig` → the text of a `.network` file.

use lanfold_proto::network::InterfaceConfig;

/// First line of every file Lanfold writes; the proof that a file is ours.
pub const MARKER: &str = "# Managed by Lanfold. Changes made here are overwritten.";

const PREFIX: &str = "05-lanfold-";
const SUFFIX: &str = ".network";

/// The file name for an interface. The name was validated by the proto crate
/// (letters, digits, `.`, `_`, `-`), so it is safe in a path.
pub fn file_name(interface: &str) -> String {
    format!("{PREFIX}{interface}{SUFFIX}")
}

/// Whether `name` has the shape of a file this backend writes.
pub(crate) fn is_ours_by_name(name: &str) -> bool {
    name.strip_prefix(PREFIX)
        .and_then(|rest| rest.strip_suffix(SUFFIX))
        .is_some_and(|n| !n.is_empty())
}

pub(crate) fn interface_of(file: &str) -> Option<&str> {
    file.strip_prefix(PREFIX)?.strip_suffix(SUFFIX)
}

pub fn render(i: &InterfaceConfig) -> String {
    let mut out = format!("{MARKER}\n[Match]\nName={}\n\n[Network]\n", i.name);
    if i.dhcp {
        out.push_str("DHCP=ipv4\n");
    }
    for a in &i.addresses {
        out.push_str(&format!("Address={a}\n"));
    }
    if let Some(gw) = i.gateway {
        out.push_str(&format!("Gateway={gw}\n"));
    }
    for d in &i.dns {
        out.push_str(&format!("DNS={d}\n"));
    }
    if let Some(mtu) = i.mtu {
        out.push_str(&format!("\n[Link]\nMTUBytes={mtu}\n"));
    }
    if let Some(s) = &i.dhcp_server {
        out.push_str(&format!(
            "\n[DHCPServer]\nPoolOffset={}\nPoolSize={}\nDefaultLeaseTimeSec={}\n",
            s.pool_offset, s.pool_size, s.lease_secs
        ));
        // Without this, networkd announces no DNS server at all.
        if !i.dns.is_empty() {
            out.push_str("EmitDNS=yes\n");
            for d in i.dns.iter().filter(|d| d.is_ipv4()) {
                out.push_str(&format!("DNS={d}\n"));
            }
        }
    }
    out
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn iface(json: serde_json::Value) -> InterfaceConfig {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn a_static_interface_renders_exactly() {
        let i = iface(serde_json::json!({
            "name": "eth1", "addresses": ["192.168.1.1/24", "fd00::1/64"],
            "gateway": "192.168.1.254", "dns": ["1.1.1.1"], "mtu": 1400
        }));
        assert_eq!(
            render(&i),
            "# Managed by Lanfold. Changes made here are overwritten.\n\
             [Match]\nName=eth1\n\n[Network]\n\
             Address=192.168.1.1/24\nAddress=fd00::1/64\nGateway=192.168.1.254\nDNS=1.1.1.1\n\n\
             [Link]\nMTUBytes=1400\n"
        );
    }

    #[test]
    fn a_dhcp_server_renders_exactly() {
        let i = iface(serde_json::json!({
            "name": "eth1", "addresses": ["192.168.1.1/24"], "dns": ["1.1.1.1", "2606:4700:4700::1111"],
            "dhcp_server": {"pool_offset": 100, "pool_size": 50, "lease_secs": 3600}
        }));
        assert_eq!(
            render(&i),
            "# Managed by Lanfold. Changes made here are overwritten.\n\
             [Match]\nName=eth1\n\n[Network]\nAddress=192.168.1.1/24\nDNS=1.1.1.1\nDNS=2606:4700:4700::1111\n\n\
             [DHCPServer]\nPoolOffset=100\nPoolSize=50\nDefaultLeaseTimeSec=3600\nEmitDNS=yes\nDNS=1.1.1.1\n"
        );
    }

    #[test]
    fn a_dhcp_interface_renders_exactly() {
        let i = iface(serde_json::json!({"name": "wan0", "dhcp": true}));
        assert_eq!(
            render(&i),
            "# Managed by Lanfold. Changes made here are overwritten.\n\
             [Match]\nName=wan0\n\n[Network]\nDHCP=ipv4\n"
        );
    }

    #[test]
    fn file_names_round_trip_and_only_ours_match() {
        assert_eq!(file_name("eth1"), "05-lanfold-eth1.network");
        assert_eq!(interface_of("05-lanfold-eth1.network"), Some("eth1"));
        assert!(is_ours_by_name("05-lanfold-a.b.network"));
        for other in [
            "10-netplan-eth1.network",
            "05-lanfold-.network",
            "05-lanfold-eth1.netdev",
            "x05-lanfold-a.network",
        ] {
            assert!(!is_ours_by_name(other), "{other}");
        }
    }
}
