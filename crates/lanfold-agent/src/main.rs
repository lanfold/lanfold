//! `lanfold-agent`: the privileged half of Lanfold.

#[cfg(unix)]
mod run {
    use std::path::PathBuf;
    use std::process::ExitCode;
    use std::time::Duration;

    use lanfold_agent::agent::{Agent, SAMPLE_EVERY};
    use lanfold_agent::server;

    const DEFAULT_SOCKET: &str = "/run/lanfold/agent.sock";
    const REDETECT_EVERY: Duration = Duration::from_secs(300);

    fn usage() {
        eprintln!("usage: lanfold-agent [--socket PATH]   (default {DEFAULT_SOCKET})");
    }

    pub fn main() -> ExitCode {
        let mut socket = PathBuf::from(DEFAULT_SOCKET);
        let mut args = std::env::args().skip(1);
        while let Some(a) = args.next() {
            match (a.as_str(), args.next()) {
                ("--socket", Some(p)) => socket = PathBuf::from(p),
                _ => {
                    usage();
                    return ExitCode::from(2);
                }
            }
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
            let listener = match server::bind(&socket).await {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("lanfold-agent: cannot listen on {}: {e}", socket.display());
                    return ExitCode::FAILURE;
                }
            };
            let agent = Agent::new();
            agent.refresh_platform().await;
            agent.sample();
            eprintln!("lanfold-agent: listening on {}", socket.display());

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

            tokio::select! {
                () = server::serve(listener, agent) => {}
                _ = tokio::signal::ctrl_c() => {}
            }
            let _ = std::fs::remove_file(&socket);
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
