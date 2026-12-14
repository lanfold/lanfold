use std::io::BufRead;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use lanfold_proto::api::Role;
use lanfold_web::agent::UnixAgent;
use lanfold_web::app::{AppState, router};
use lanfold_web::assets::Assets;
use lanfold_web::config::{DEFAULT_CONFIG, WebConfig};
use lanfold_web::users::{UserRecord, UsersFile, hash_password};

const USAGE: &str = "usage:
  lanfold-web serve [--listen ADDR] [--agent-socket PATH] [--users-file PATH]
                    [--web-root DIR] [--secure-cookie] [--config FILE]
  lanfold-web user add NAME [--role admin|operator|viewer] [--users-file PATH]
                    (the password is read from the first line of stdin)
  lanfold-web user list [--users-file PATH]";

fn fail(msg: &str) -> ExitCode {
    eprintln!("lanfold-web: {msg}");
    ExitCode::FAILURE
}

fn usage() -> ExitCode {
    eprintln!("{USAGE}");
    ExitCode::from(2)
}

/// Flags shared by the subcommands.
#[derive(Default)]
struct Flags {
    listen: Option<String>,
    agent_socket: Option<PathBuf>,
    users_file: Option<PathBuf>,
    web_root: Option<PathBuf>,
    config: Option<PathBuf>,
    secure_cookie: bool,
    role: Option<String>,
    positional: Vec<String>,
}

fn parse_flags(args: impl Iterator<Item = String>) -> Option<Flags> {
    let mut f = Flags::default();
    let mut args = args;
    while let Some(a) = args.next() {
        match a.as_str() {
            "--listen" => f.listen = Some(args.next()?),
            "--agent-socket" => f.agent_socket = Some(args.next()?.into()),
            "--users-file" => f.users_file = Some(args.next()?.into()),
            "--web-root" => f.web_root = Some(args.next()?.into()),
            "--config" => f.config = Some(args.next()?.into()),
            "--role" => f.role = Some(args.next()?),
            "--secure-cookie" => f.secure_cookie = true,
            s if s.starts_with("--") => return None,
            _ => f.positional.push(a),
        }
    }
    Some(f)
}

fn load_config(f: &Flags) -> Result<WebConfig, String> {
    let mut cfg = WebConfig::default();
    // The default config file is optional; one named with --config must exist.
    match (
        &f.config,
        std::fs::read_to_string(f.config.as_deref().unwrap_or(DEFAULT_CONFIG.as_ref())),
    ) {
        (_, Ok(text)) => cfg = cfg.with_toml(&text)?,
        (Some(p), Err(e)) => return Err(format!("cannot read {}: {e}", p.display())),
        (None, Err(_)) => {}
    }
    if let Some(l) = &f.listen {
        cfg.listen = l.parse().map_err(|e| format!("--listen {l}: {e}"))?;
    }
    if let Some(p) = &f.agent_socket {
        cfg.agent_socket = p.clone();
    }
    if let Some(p) = &f.users_file {
        cfg.users_file = p.clone();
    }
    if let Some(p) = &f.web_root {
        cfg.web_root = Some(p.clone());
    }
    cfg.secure_cookie |= f.secure_cookie;
    Ok(cfg)
}

pub fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    let Some(cmd) = args.next() else {
        return usage();
    };
    let Some(flags) = parse_flags(args) else {
        return usage();
    };
    let cfg = match load_config(&flags) {
        Ok(c) => c,
        Err(e) => return fail(&e),
    };
    match (cmd.as_str(), flags.positional.first().map(String::as_str)) {
        ("serve", None) => serve(cfg),
        ("user", Some("add")) => match flags.positional.get(1) {
            Some(name) if flags.positional.len() == 2 => {
                user_add(&cfg, name, flags.role.as_deref())
            }
            _ => usage(),
        },
        ("user", Some("list")) if flags.positional.len() == 1 => user_list(&cfg),
        _ => usage(),
    }
}

fn user_add(cfg: &WebConfig, name: &str, role: Option<&str>) -> ExitCode {
    let role = match role.unwrap_or("viewer") {
        "admin" => Role::Admin,
        "operator" => Role::Operator,
        "viewer" => Role::Viewer,
        other => {
            return fail(&format!(
                "unknown role {other:?} (admin, operator or viewer)"
            ));
        }
    };
    if name.is_empty() || name.len() > 64 || name.chars().any(char::is_control) {
        return fail("invalid user name");
    }
    let mut password = String::new();
    if std::io::stdin().lock().read_line(&mut password).is_err() {
        return fail("cannot read the password from stdin");
    }
    let password = password.trim_end_matches(['\n', '\r']);
    if password.len() < 8 {
        return fail(
            "the password must be at least 8 characters (read from the first line of stdin)",
        );
    }
    let hash = match hash_password(password) {
        Ok(h) => h,
        Err(e) => return fail(&format!("cannot hash the password: {e}")),
    };
    let mut file = match UsersFile::load(&cfg.users_file) {
        Ok(f) => f,
        Err(e) => return fail(&format!("cannot read {}: {e}", cfg.users_file.display())),
    };
    // Changing an existing user keeps their last sign-in.
    let last_login_ms = file.get(name).and_then(|u| u.last_login_ms);
    file.upsert(UserRecord {
        name: name.to_owned(),
        role,
        password_hash: hash,
        last_login_ms,
    });
    if let Err(e) = file.save(&cfg.users_file) {
        return fail(&format!("cannot write {}: {e}", cfg.users_file.display()));
    }
    eprintln!(
        "lanfold-web: saved user {name} in {}",
        cfg.users_file.display()
    );
    ExitCode::SUCCESS
}

fn user_list(cfg: &WebConfig) -> ExitCode {
    match UsersFile::load(&cfg.users_file) {
        Ok(f) => {
            for u in f.users {
                println!("{}\t{:?}", u.name, u.role);
            }
            ExitCode::SUCCESS
        }
        Err(e) => fail(&format!("cannot read {}: {e}", cfg.users_file.display())),
    }
}

fn serve(cfg: WebConfig) -> ExitCode {
    let rt = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(e) => return fail(&format!("cannot start the runtime: {e}")),
    };
    rt.block_on(async move {
        let listener = match tokio::net::TcpListener::bind(cfg.listen).await {
            Ok(l) => l,
            Err(e) => return fail(&format!("cannot listen on {}: {e}", cfg.listen)),
        };
        let assets = cfg.web_root.clone().map_or(Assets::Embedded, Assets::Dir);
        let state = AppState::new(
            Arc::new(UnixAgent::new(&cfg.agent_socket)),
            cfg.users_file.clone(),
            assets,
            cfg.secure_cookie,
            cfg.listen.port(),
        );
        eprintln!(
            "lanfold-web: listening on http://{} (agent {}, users {})",
            cfg.listen,
            cfg.agent_socket.display(),
            cfg.users_file.display()
        );
        let served = axum::serve(listener, router(state))
            .with_graceful_shutdown(async {
                let _ = tokio::signal::ctrl_c().await;
            })
            .await;
        match served {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => fail(&format!("server error: {e}")),
        }
    })
}
