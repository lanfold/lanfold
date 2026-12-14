//! Detection against the recorded fixtures in `fixtures/`; runs on every OS.

use std::path::PathBuf;

use lanfold_platform::{
    BoardProfile, DbusStatus, Fixture, InitSystem, InterfaceKind, Libc, ModuleState, PlatformInfo,
};

fn detect(name: &str) -> PlatformInfo {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(name);
    Fixture::load(&dir)
        .unwrap_or_else(|e| panic!("fixture {name}: {e}"))
        .detector()
        .detect()
}

fn binary(info: &PlatformInfo, name: &str) -> Option<String> {
    info.binaries
        .iter()
        .find(|b| b.name == name)
        .and_then(|b| b.path.clone())
}

fn module(info: &PlatformInfo, name: &str) -> ModuleState {
    info.kernel
        .modules
        .iter()
        .find(|m| m.name == name)
        .map(|m| m.state)
        .unwrap_or_else(|| panic!("module {name} not reported"))
}

fn dbus_active(info: &PlatformInfo, name: &str) -> bool {
    match &info.dbus {
        DbusStatus::Available { services } => services.iter().any(|s| s.name == name && s.active),
        DbusStatus::Unavailable { .. } => false,
    }
}

fn iface_kind(info: &PlatformInfo, name: &str) -> InterfaceKind {
    info.interfaces
        .iter()
        .find(|i| i.name == name)
        .map(|i| i.kind)
        .unwrap_or_else(|| panic!("interface {name} not reported"))
}

#[test]
fn debian_13_nm_rpi4() {
    let info = detect("debian-13-nm-rpi4");
    assert_eq!(info.os.id.as_deref(), Some("debian"));
    assert_eq!(info.os.version_id.as_deref(), Some("13"));
    assert_eq!(info.arch, "aarch64");
    assert_eq!(info.libc, Libc::Glibc);
    assert_eq!(info.init, InitSystem::Systemd);
    assert_eq!(info.board.profile, BoardProfile::Rpi4);
    assert!(dbus_active(&info, "org.freedesktop.NetworkManager"));
    assert!(!dbus_active(&info, "org.freedesktop.network1"));
    assert_eq!(module(&info, "nf_tables"), ModuleState::Loaded);
    assert_eq!(module(&info, "wireguard"), ModuleState::Available);
    assert_eq!(
        binary(&info, "hostapd").as_deref(),
        Some("/usr/sbin/hostapd")
    );
    assert_eq!(binary(&info, "dnf"), None);
    assert_eq!(iface_kind(&info, "wlan0"), InterfaceKind::Wireless);
    assert_eq!(iface_kind(&info, "end0"), InterfaceKind::Ethernet);
    assert_eq!(iface_kind(&info, "docker0"), InterfaceKind::Bridge);
    assert_eq!(iface_kind(&info, "tailscale0"), InterfaceKind::Tunnel);
    // `/sys/class/net/bonding_masters` is a file, not an interface.
    assert!(info.interfaces.iter().all(|i| i.name != "bonding_masters"));
}

#[test]
fn ubuntu_2404_netplan() {
    let info = detect("ubuntu-24.04-netplan");
    assert_eq!(info.os.id.as_deref(), Some("ubuntu"));
    assert_eq!(info.os.id_like, ["debian"]);
    assert_eq!(info.libc, Libc::Glibc);
    assert_eq!(info.board.profile, BoardProfile::VirtualMachine);
    assert!(dbus_active(&info, "org.freedesktop.network1"));
    assert!(dbus_active(&info, "org.freedesktop.resolve1"));
    assert!(!dbus_active(&info, "org.freedesktop.NetworkManager"));
    assert_eq!(module(&info, "sch_cake"), ModuleState::Available);
    assert!(binary(&info, "netplan").is_some());
    assert!(info.interfaces.iter().all(|i| !i.wireless));
}

#[test]
fn alpine_openrc() {
    let info = detect("alpine-openrc");
    assert_eq!(info.os.id.as_deref(), Some("alpine"));
    assert_eq!(info.libc, Libc::Musl);
    assert_eq!(info.init, InitSystem::Openrc);
    assert_eq!(info.board.profile, BoardProfile::GenericX86);
    assert!(matches!(info.dbus, DbusStatus::Unavailable { .. }));
    assert_eq!(module(&info, "wireguard"), ModuleState::Loaded);
    assert_eq!(module(&info, "sch_cake"), ModuleState::Missing);
    assert_eq!(binary(&info, "apk").as_deref(), Some("/sbin/apk"));
    assert_eq!(iface_kind(&info, "wg0"), InterfaceKind::Wireguard);
}

#[test]
fn json_round_trip() {
    let info = detect("debian-13-nm-rpi4");
    let json = serde_json::to_string(&info).expect("serialize");
    let back: PlatformInfo = serde_json::from_str(&json).expect("deserialize");
    assert_eq!(info, back);
}

#[test]
fn missing_fixture_is_an_error() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/does-not-exist");
    assert!(Fixture::load(&dir).is_err());
}
