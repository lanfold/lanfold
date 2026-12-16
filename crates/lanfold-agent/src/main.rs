//! `lanfold-agent`: the privileged half of Lanfold.

#[cfg(unix)]
mod run {
    use std::path::PathBuf;
    use std::process::ExitCode;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use lanfold_agent::agent::{Agent, SAMPLE_EVERY};
    use lanfold_agent::server;
    use lanfold_core::apply::{Applier, Engine, Tick};
    use lanfold_core::audit::FileAudit;
    use lanfold_core::store::StateStore;

    const DEFAULT_SOCKET: &str = "/run/lanfold/agent.sock";
    const DEFAULT_STATE_DIR: &str = "/etc/lanfold/state";
    const DEFAULT_AUDIT_LOG: &str = "/var/lib/lanfold/audit.log";
    const DEFAULT_CONFIRM_WINDOW_S: u64 = 90;
    const DEFAULT_NETWORKD_DIR: &str = "/etc/systemd/network";
    const REDETECT_EVERY: Duration = Duration::from_secs(300);
    const TICK_EVERY: Duration = Duration::from_secs(1);

    struct Options {
        socket: PathBuf,
        socket_group: Option<String>,
        state_dir: PathBuf,
        audit_log: PathBuf,
        confirm_window: Duration,
        /// networkd's configuration directory.
        network_dir: Option<PathBuf>,
        /// Which network backend applies network changes. Off unless asked for:
        /// changing a machine's addressing must be a deliberate choice.
        network: NetBackend,
        /// Run Lanfold's own dnsmasq for DHCP and DNS on the LAN. Off unless asked for.
        dhcp: bool,
        dhcp_config: Option<PathBuf>,
        dhcp_leases: Option<PathBuf>,
        /// Run hostapd for Wi-Fi access points. Off unless asked for.
        wifi: bool,
        wifi_dir: Option<PathBuf>,
        /// Scan for and join Wi-Fi networks through NetworkManager. Off unless asked for.
        wifi_client: bool,
        /// Keep the default routes over several uplinks (failover, load balance). Off unless asked for.
        wan: bool,
        /// Where installed plugins live (one directory each); plugins are off without it.
        plugins_dir: Option<PathBuf>,
        plugins_data: Option<PathBuf>,
        /// Run plugins as hardened systemd units (`lanfold-plugin@.service`) instead of as children.
        plugins_sandbox: bool,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum NetBackend {
        Off,
        Networkd,
        NetworkManager,
        /// The one running on this machine, NetworkManager first (as the Backends page shows).
        Auto,
    }

    impl NetBackend {
        fn parse(s: &str) -> Option<Self> {
            match s {
                "off" => Some(Self::Off),
                "networkd" | "systemd-networkd" => Some(Self::Networkd),
                "networkmanager" | "NetworkManager" | "nm" => Some(Self::NetworkManager),
                "auto" => Some(Self::Auto),
                _ => None,
            }
        }
    }

    fn usage() {
        eprintln!(
            "usage: lanfold-agent [--socket PATH] [--socket-group GROUP] [--state-dir DIR] [--audit-log FILE] [--confirm-window SECONDS]\n\
             \x20                    [--network-backend off|networkd|networkmanager|auto] [--network-dir DIR]\n\
             \x20                    [--dhcp-backend off|dnsmasq] [--dhcp-config FILE] [--dhcp-leases FILE]\n\
             \x20                    [--wifi-backend off|hostapd] [--wifi-dir DIR]\n\
             \x20                    [--wifi-client off|networkmanager]\n\
             \x20                    [--wan-backend off|routes]\n\
             \x20                    [--plugins-dir DIR] [--plugins-data DIR] [--plugins-sandbox off|systemd]\n\
             defaults: {DEFAULT_SOCKET}, {DEFAULT_STATE_DIR}, {DEFAULT_AUDIT_LOG}, {DEFAULT_CONFIRM_WINDOW_S}, network off\n\
             (--network-dir alone means networkd; networkd's directory defaults to {DEFAULT_NETWORKD_DIR})"
        );
    }

    fn parse() -> Option<Options> {
        let mut o = Options {
            socket: PathBuf::from(DEFAULT_SOCKET),
            socket_group: None,
            state_dir: PathBuf::from(DEFAULT_STATE_DIR),
            audit_log: PathBuf::from(DEFAULT_AUDIT_LOG),
            confirm_window: Duration::from_secs(DEFAULT_CONFIRM_WINDOW_S),
            network_dir: None,
            network: NetBackend::Off,
            dhcp: false,
            dhcp_config: None,
            dhcp_leases: None,
            wifi: false,
            wifi_dir: None,
            wifi_client: false,
            wan: false,
            plugins_dir: None,
            plugins_data: None,
            plugins_sandbox: false,
        };
        let mut chosen = None;
        let mut args = std::env::args().skip(1);
        while let Some(a) = args.next() {
            let value = args.next()?;
            match a.as_str() {
                "--socket" => o.socket = PathBuf::from(value),
                "--socket-group" => o.socket_group = Some(value),
                "--state-dir" => o.state_dir = PathBuf::from(value),
                "--audit-log" => o.audit_log = PathBuf::from(value),
                "--network-dir" => o.network_dir = Some(PathBuf::from(value)),
                "--dhcp-backend" => {
                    o.dhcp = match value.as_str() {
                        "dnsmasq" => true,
                        "off" => false,
                        _ => return None,
                    }
                }
                "--wifi-backend" => {
                    o.wifi = match value.as_str() {
                        "hostapd" => true,
                        "off" => false,
                        _ => return None,
                    }
                }
                "--wan-backend" => {
                    o.wan = match value.as_str() {
                        "routes" => true,
                        "off" => false,
                        _ => return None,
                    }
                }
                "--plugins-dir" => o.plugins_dir = Some(PathBuf::from(value)),
                "--plugins-data" => o.plugins_data = Some(PathBuf::from(value)),
                "--plugins-sandbox" => {
                    o.plugins_sandbox = match value.as_str() {
                        "systemd" => true,
                        "off" => false,
                        _ => return None,
                    }
                }
                "--wifi-client" => {
                    o.wifi_client = match value.as_str() {
                        "networkmanager" => true,
                        "off" => false,
                        _ => return None,
                    }
                }
                "--wifi-dir" => o.wifi_dir = Some(PathBuf::from(value)),
                "--dhcp-config" => o.dhcp_config = Some(PathBuf::from(value)),
                "--dhcp-leases" => o.dhcp_leases = Some(PathBuf::from(value)),
                "--network-backend" => chosen = Some(NetBackend::parse(&value)?),
                "--confirm-window" => {
                    let s: u64 = value.parse().ok().filter(|s| (5..=3600).contains(s))?;
                    o.confirm_window = Duration::from_secs(s);
                }
                _ => return None,
            }
        }
        o.network = match (chosen, &o.network_dir) {
            (Some(n), _) => n,
            (None, Some(_)) => NetBackend::Networkd,
            (None, None) => NetBackend::Off,
        };
        // A networkd directory with another backend is a mistake, not a preference.
        if o.network_dir.is_some() && !matches!(o.network, NetBackend::Networkd | NetBackend::Auto)
        {
            return None;
        }
        Some(o)
    }

    /// `Auto` → the backend that is running, from the bus names (same rule as the
    /// Backends page). Runs before the async runtime starts: the probe blocks.
    fn resolve(network: NetBackend) -> NetBackend {
        if network != NetBackend::Auto {
            return network;
        }
        let names = lanfold_platform::system_probe()
            .list_names()
            .unwrap_or_default();
        let has = |n: &str| names.iter().any(|x| x == n);
        if has("org.freedesktop.NetworkManager") {
            NetBackend::NetworkManager
        } else if has("org.freedesktop.network1") {
            NetBackend::Networkd
        } else {
            NetBackend::Off
        }
    }

    #[cfg(all(target_os = "linux", feature = "backend-dnsmasq"))]
    fn dnsmasq_paths(o: &Options) -> lanfold_backend_dnsmasq::Paths {
        let mut p = lanfold_backend_dnsmasq::Paths::default();
        if let Some(c) = &o.dhcp_config {
            p.config.clone_from(c);
        }
        if let Some(l) = &o.dhcp_leases {
            p.leases.clone_from(l);
        }
        p
    }

    /// The Multi-WAN state the applier and the health monitor share.
    #[cfg(all(target_os = "linux", feature = "backend-wan"))]
    type WanShared = lanfold_backend_wan::Shared;
    #[cfg(not(all(target_os = "linux", feature = "backend-wan")))]
    type WanShared = ();

    fn engine(o: &Options, audit: Arc<FileAudit>, wan: &WanShared) -> Engine {
        let _ = wan;
        // Dependency order: the network first, then the firewall on top of it.
        let mut appliers: Vec<Arc<dyn Applier>> = Vec::new();
        match o.network {
            #[cfg(all(target_os = "linux", feature = "backend-networkd"))]
            NetBackend::Networkd => {
                let dir = o
                    .network_dir
                    .clone()
                    .unwrap_or_else(|| PathBuf::from(DEFAULT_NETWORKD_DIR));
                appliers.push(Arc::new(lanfold_backend_networkd::NetworkdApplier::new(
                    dir,
                )));
            }
            #[cfg(all(target_os = "linux", feature = "backend-nm"))]
            NetBackend::NetworkManager => {
                appliers.push(Arc::new(lanfold_backend_nm::NmApplier::system()));
            }
            NetBackend::Off => {}
            other => eprintln!(
                "lanfold-agent: WARNING: the {other:?} network backend is not built into this agent; network changes are off"
            ),
        }
        // DHCP and DNS come after the network (the addresses it serves must exist) and
        // before the firewall.
        #[cfg(all(target_os = "linux", feature = "backend-dnsmasq"))]
        if o.dhcp {
            appliers.push(Arc::new(lanfold_backend_dnsmasq::DnsmasqApplier::new(
                dnsmasq_paths(o),
            )));
        }
        #[cfg(all(target_os = "linux", feature = "backend-nft"))]
        appliers.push(Arc::new(lanfold_backend_nft::NftApplier::system()));
        // Uplinks come right after the network: they pick which default route wins.
        #[cfg(all(target_os = "linux", feature = "backend-wan"))]
        if o.wan {
            appliers.push(Arc::new(lanfold_backend_wan::WanApplier::new(wan.clone())));
        }
        // Access points last: they sit on top of the interfaces and their addresses.
        #[cfg(all(target_os = "linux", feature = "backend-hostapd"))]
        if o.wifi {
            let mut paths = lanfold_backend_hostapd::Paths::default();
            if let Some(d) = &o.wifi_dir {
                paths.dir.clone_from(d);
            }
            appliers.push(Arc::new(lanfold_backend_hostapd::HostapdApplier::new(
                paths,
            )));
        }
        Engine::new(
            appliers,
            StateStore::new(&o.state_dir),
            audit,
            o.confirm_window,
        )
    }

    pub fn main() -> ExitCode {
        let Some(mut opts) = parse() else {
            usage();
            return ExitCode::from(2);
        };
        let asked = opts.network;
        opts.network = resolve(asked);
        match (asked, opts.network) {
            (NetBackend::Auto, NetBackend::Off) => eprintln!(
                "lanfold-agent: no running NetworkManager or systemd-networkd found; network changes are off"
            ),
            (_, NetBackend::Off) => {}
            (_, n) => eprintln!("lanfold-agent: network backend: {n:?}"),
        }
        if opts.dhcp {
            eprintln!("lanfold-agent: DHCP and DNS backend: dnsmasq");
        }
        if opts.wifi {
            eprintln!("lanfold-agent: Wi-Fi backend: hostapd");
        }
        if opts.wan {
            eprintln!("lanfold-agent: Multi-WAN backend: routes");
        }
        let rt = match tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
        {
            Ok(rt) => rt,
            Err(e) => {
                eprintln!("lanfold-agent: cannot start the runtime: {e}");
                return ExitCode::FAILURE;
            }
        };
        rt.block_on(async move {
            // Every change is recorded in the audit log, so an agent that cannot write it does
            // not start: finding out in the middle of a firewall change is too late.
            let audit = Arc::new(FileAudit::new(&opts.audit_log));
            if let Err(e) = audit.check() {
                eprintln!(
                    "lanfold-agent: cannot write the audit log {}: {e}\n  \
                     (as root in /tmp, `fs.protected_regular` refuses files owned by another user: \
                     remove the old file or use another path with --audit-log)",
                    opts.audit_log.display()
                );
                return ExitCode::FAILURE;
            }
            let wan = WanShared::default();
            let engine = Arc::new(engine(&opts, audit.clone(), &wan));
            // An apply that was waiting for confirmation when the last agent died
            // (crash, reboot) is undone before anything else happens.
            match engine.recover().await {
                Ok(true) => eprintln!(
                    "lanfold-agent: rolled back an unconfirmed apply from the previous run"
                ),
                Ok(false) => {}
                Err(e) => {
                    eprintln!("lanfold-agent: recovery failed, check the firewall by hand: {e}")
                }
            }
            // Then the configurations the user confirmed come back: the kernel's firewall does
            // not survive a reboot. Only confirmed state, and no confirmation window.
            match engine.restore_confirmed().await {
                Ok(reports) => {
                    for r in reports {
                        match r.result {
                            Ok(()) => eprintln!(
                                "lanfold-agent: restored the confirmed {} configuration",
                                r.category
                            ),
                            Err(e) => eprintln!(
                                "lanfold-agent: WARNING: the confirmed {} configuration could not be restored and is NOT active: {e}",
                                r.category
                            ),
                        }
                    }
                }
                Err(e) => eprintln!("lanfold-agent: WARNING: could not restore confirmed configurations: {e}"),
            }
            let listener = match server::bind(&opts.socket).await {
                Ok(l) => l,
                Err(e) => {
                    eprintln!(
                        "lanfold-agent: cannot listen on {}: {e}",
                        opts.socket.display()
                    );
                    return ExitCode::FAILURE;
                }
            };
            if let Some(group) = &opts.socket_group
                && let Err(e) = server::set_group(&opts.socket, group)
            {
                eprintln!(
                    "lanfold-agent: cannot give {} to group {group}: {e}",
                    opts.socket.display()
                );
                let _ = std::fs::remove_file(&opts.socket);
                return ExitCode::FAILURE;
            }
            let mut agent = Agent::new()
                .with_engine(engine.clone())
                .with_audit(audit.clone());
            #[cfg(all(target_os = "linux", feature = "backend-dnsmasq"))]
            if opts.dhcp {
                agent = agent.with_leases(dnsmasq_paths(&opts).leases);
            }
            #[cfg(all(target_os = "linux", feature = "backend-wan"))]
            if opts.wan {
                let shared = wan.clone();
                agent = agent.with_wan_up(lanfold_agent::agent::WanUp(Arc::new(move || shared.up())));
                tokio::spawn(
                    lanfold_backend_wan::Monitor::new(wan.clone(), Arc::new(lanfold_backend_wan::SystemRunner)).run(),
                );
            }
            #[cfg(all(target_os = "linux", feature = "backend-nm"))]
            if opts.wifi_client {
                agent = agent.with_wifi_client(Arc::new(lanfold_backend_nm::NmWifi::system()));
            }
            if let Some(dir) = &opts.plugins_dir {
                let host = lanfold_plugin_host::Host {
                    plugins_dir: dir.clone(),
                    run_dir: opts.socket.parent().map_or_else(|| PathBuf::from("."), PathBuf::from).join("plugins"),
                    data_dir: opts.plugins_data.clone().unwrap_or_else(|| PathBuf::from("/var/lib/lanfold/plugins")),
                    sandbox: opts.plugins_sandbox.then(lanfold_plugin_host::Sandbox::default),
                };
                let plugins = lanfold_agent::plugins::Plugins::start(host).await;
                for p in plugins.problems() {
                    eprintln!("lanfold-agent: plugin: {p}");
                }
                agent = agent.with_plugins(Arc::new(plugins));
            }
            agent.refresh_platform().await;
            agent.sample();
            eprintln!(
                "lanfold-agent: listening on {} (state {}, audit {})",
                opts.socket.display(),
                opts.state_dir.display(),
                opts.audit_log.display()
            );

            let sampler = agent.clone();
            tokio::spawn(async move {
                let mut tick = tokio::time::interval(SAMPLE_EVERY);
                loop {
                    tick.tick().await;
                    sampler.sample();
                }
            });
            let detector = agent.clone();
            tokio::spawn(async move {
                let mut tick = tokio::time::interval(REDETECT_EVERY);
                tick.tick().await; // the first tick is immediate; detection just ran
                loop {
                    tick.tick().await;
                    detector.refresh_platform().await;
                }
            });
            // The confirmation timer lives here, not in the browser.
            let timer = engine.clone();
            tokio::spawn(async move {
                let mut tick = tokio::time::interval(TICK_EVERY);
                loop {
                    tick.tick().await;
                    if let Tick::RolledBack(why) = timer.tick(Instant::now()).await {
                        eprintln!("lanfold-agent: rolled back an apply: {why}");
                    }
                }
            });

            tokio::select! {
                () = server::serve(listener, agent) => {}
                _ = tokio::signal::ctrl_c() => {}
            }
            let _ = std::fs::remove_file(&opts.socket);
            ExitCode::SUCCESS
        })
    }
}

#[cfg(unix)]
fn main() -> std::process::ExitCode {
    run::main()
}

#[cfg(not(unix))]
fn main() -> std::process::ExitCode {
    eprintln!("lanfold-agent runs on Linux only");
    std::process::ExitCode::from(2)
}
