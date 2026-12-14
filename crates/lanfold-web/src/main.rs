//! `lanfold-web`: the unprivileged web server.
//!
//! ```text
//! lanfold-web serve [--listen ADDR] [--agent-socket PATH] [--users-file PATH]
//!                   [--web-root DIR] [--secure-cookie] [--config FILE]
//! lanfold-web user add NAME [--role admin|operator|viewer] [--users-file PATH]   (password on stdin)
//! lanfold-web user list [--users-file PATH]
//! ```

#[cfg(unix)]
mod cli;

#[cfg(unix)]
fn main() -> std::process::ExitCode {
    cli::main()
}

#[cfg(not(unix))]
fn main() -> std::process::ExitCode {
    eprintln!("lanfold-web runs on Linux only (use `pnpm dev` in web/ for the fake API)");
    std::process::ExitCode::from(2)
}
