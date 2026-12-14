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
    const REDETECT_EVERY: Duration = Duration::from_secs(300);
    const TICK_EVERY: Duration = Duration::from_secs(1);

    struct Options {
        socket: PathBuf,
        socket_group: Option<String>,
        state_dir: PathBuf,
        audit_log: PathBuf,
        confirm_window: Duration,
        /// networkd's configuration directory; the network backend is off without it.
        network_dir: Option<PathBuf>,
    }

    fn usage() {
        eprintln!(
            "usage: lanfold-agent [--socket PATH] [--socket-group GROUP] [--state-dir DIR] [--audit-log FILE] [--confirm-window SECONDS] [--network-dir DIR]\n\
             defaults: {DEFAULT_SOCKET}, {DEFAULT_STATE_DIR}, {DEFAULT_AUDIT_LOG}, {DEFAULT_CONFIRM_WINDOW_S}"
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
        };
        let mut args = std::env::args().skip(1);
        while let Some(a) = args.next() {
            let value = args.next()?;
            match a.as_str() {
                "--socket" => o.socket = PathBuf::from(value),
                "--socket-group" => o.socket_group = Some(value),
                "--state-dir" => o.state_dir = PathBuf::from(value),
                "--audit-log" => o.audit_log = PathBuf::from(value),
                "--network-dir" => o.network_dir = Some(PathBuf::from(value)),
                "--confirm-window" => {
                    let s: u64 = value.parse().ok().filter(|s| (5..=3600).contains(s))?;
                    o.confirm_window = Duration::from_secs(s);
                }
                _ => return None,
            }
        }
        Some(o)
    }

    fn engine(o: &Options, audit: Arc<FileAudit>) -> Engine {
        // Dependency order: the network first, then the firewall on top of it.
        let mut appliers: Vec<Arc<dyn Applier>> = Vec::new();
        #[cfg(all(target_os = "linux", feature = "backend-networkd"))]
        if let Some(dir) = &o.network_dir {
            appliers.push(Arc::new(lanfold_backend_networkd::NetworkdApplier::new(
                dir,
            )));
        }
        #[cfg(all(target_os = "linux", feature = "backend-nft"))]
        appliers.push(Arc::new(lanfold_backend_nft::NftApplier::system()));
        Engine::new(
            appliers,
            StateStore::new(&o.state_dir),
            audit,
            o.confirm_window,
        )
    }

    pub fn main() -> ExitCode {
        let Some(opts) = parse() else {
            usage();
            return ExitCode::from(2);
        };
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
            let engine = Arc::new(engine(&opts, audit.clone()));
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
            let agent = Agent::new()
                .with_engine(engine.clone())
                .with_audit(audit.clone());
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
