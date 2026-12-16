//! Running a program for a backend, behind a trait so tests can script the answers.

use std::process::Stdio;
use std::time::Duration;

use crate::apply::BoxFuture;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CmdOutput {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Runs `systemctl`, `dnsmasq --test` and `ip` (to read an interface's addresses). A trait so tests can script the answers.
pub trait Runner: Send + Sync {
    fn run<'a>(
        &'a self,
        program: &'static str,
        args: &'a [&'a str],
    ) -> BoxFuture<'a, Result<CmdOutput, String>>;
}

/// The real thing: the program from `$PATH`, an argument array, a time limit.
#[derive(Debug, Clone, Default)]
pub struct SystemRunner;

impl Runner for SystemRunner {
    fn run<'a>(
        &'a self,
        program: &'static str,
        args: &'a [&'a str],
    ) -> BoxFuture<'a, Result<CmdOutput, String>> {
        Box::pin(async move {
            let child = tokio::process::Command::new(program)
                .args(args)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .spawn()
                .map_err(|e| format!("cannot run {program}: {e}"))?;
            let out = tokio::time::timeout(Duration::from_secs(30), child.wait_with_output())
                .await
                .map_err(|_| format!("{program} did not finish in 30 seconds"))?
                .map_err(|e| e.to_string())?;
            Ok(CmdOutput {
                success: out.status.success(),
                stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&out.stderr).trim().to_owned(),
            })
        })
    }
}
