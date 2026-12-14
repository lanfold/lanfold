//! The agent socket: line-delimited JSON requests, one response per request.

use std::io;
use std::path::Path;

use lanfold_proto::api::ApiError;
use lanfold_proto::rpc::{Request, Response};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

use crate::agent::Agent;

/// A request line larger than this is refused (the real ones are tiny).
const MAX_LINE: usize = 64 * 1024;

/// Binds the socket, replacing a stale file left by a crashed agent but never
/// one that another agent still answers on.
pub async fn bind(path: &Path) -> io::Result<UnixListener> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    if path.exists() {
        if UnixStream::connect(path).await.is_ok() {
            return Err(io::Error::new(
                io::ErrorKind::AddrInUse,
                format!("another agent is already listening on {}", path.display()),
            ));
        }
        std::fs::remove_file(path)?;
    }
    let listener = UnixListener::bind(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Owner and group only (the web server's group); never world-accessible.
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o660))?;
    }
    Ok(listener)
}

/// Gives the socket to `group` (name or gid), keeping it at 0660: the web server
/// runs as a member of that group and nobody else can talk to the agent.
#[cfg(unix)]
pub fn set_group(path: &Path, group: &str) -> io::Result<()> {
    let text = std::fs::read_to_string("/etc/group").unwrap_or_default();
    let gid = crate::parse::parse_group(&text, group).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            format!("no group {group:?} in /etc/group"),
        )
    })?;
    std::os::unix::fs::chown(path, None, Some(gid))
}

/// Accepts connections until the future is dropped.
pub async fn serve(listener: UnixListener, agent: Agent) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let agent = agent.clone();
                tokio::spawn(async move {
                    if let Err(e) = connection(stream, &agent).await {
                        eprintln!("lanfold-agent: connection ended: {e}");
                    }
                });
            }
            Err(e) => {
                eprintln!("lanfold-agent: accept failed: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            }
        }
    }
}

async fn connection(stream: UnixStream, agent: &Agent) -> io::Result<()> {
    let (read, mut write) = stream.into_split();
    let mut lines = BufReader::new(read).lines();
    while let Some(line) = lines.next_line().await? {
        let response = if line.len() > MAX_LINE {
            Response::err(0, ApiError::new("too_large", "error.not_found"))
        } else {
            match serde_json::from_str::<Request>(&line) {
                Ok(req) => agent.handle(&req).await,
                Err(e) => Response::err(
                    0,
                    ApiError::new("bad_request", "error.not_found").with_detail(e.to_string()),
                ),
            }
        };
        let mut out = serde_json::to_vec(&response).map_err(io::Error::other)?;
        out.push(b'\n');
        write.write_all(&out).await?;
    }
    Ok(())
}
