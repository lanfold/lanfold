//! The plugin side (a unix socket server) and a small client for the host side and tests.

use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::Arc;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

use crate::rpc::{INVALID_REQUEST, METHOD_NOT_FOUND, Request, Response, RpcError};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What a plugin is: its own methods. `plugin.info` is answered by the SDK.
pub trait Plugin: Send + Sync + 'static {
    fn id(&self) -> &str;
    fn version(&self) -> &str;
    /// Answers one call; return `METHOD_NOT_FOUND` for names the plugin does not know.
    fn handle<'a>(
        &'a self,
        method: &'a str,
        params: Value,
    ) -> BoxFuture<'a, Result<Value, RpcError>>;
}

/// A shared plugin, as [`serve`] takes it.
pub type Handler = Arc<dyn Plugin>;

/// The parent process id, from `/proc` (Linux); `None` where that is not available.
fn parent_pid() -> Option<u32> {
    let stat = std::fs::read_to_string("/proc/self/stat").ok()?;
    // `pid (comm) state ppid ...`: comm may hold spaces, so count from the last `)`.
    stat.rsplit_once(')')?
        .1
        .split_whitespace()
        .nth(1)?
        .parse()
        .ok()
}

/// A plugin has no use without the agent that started it, and killing the agent (a restart,
/// a crash) does not stop its children: when the parent changes, the plugin exits.
fn exit_with_parent() {
    let Some(parent) = parent_pid() else { return };
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if parent_pid() != Some(parent) {
                std::process::exit(0);
            }
        }
    });
}

/// Listens on `socket` until the process ends (or its parent does). A stale socket file is replaced.
pub async fn serve(socket: &Path, plugin: Handler) -> std::io::Result<()> {
    exit_with_parent();
    let _ = std::fs::remove_file(socket);
    let listener = UnixListener::bind(socket)?;
    loop {
        let (stream, _) = listener.accept().await?;
        let plugin = plugin.clone();
        tokio::spawn(async move {
            let (r, mut w) = stream.into_split();
            let mut lines = BufReader::new(r).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let resp = match serde_json::from_str::<Request>(&line) {
                    Ok(req) if req.jsonrpc == "2.0" => {
                        let out = match req.method.as_str() {
                            "plugin.info" => Ok(
                                serde_json::json!({"id": plugin.id(), "version": plugin.version()}),
                            ),
                            m => plugin.handle(m, req.params).await,
                        };
                        Response::from_result(req.id, out)
                    }
                    _ => Response::from_result(
                        0,
                        Err(RpcError::new(INVALID_REQUEST, "not a JSON-RPC 2.0 request")),
                    ),
                };
                let Ok(mut text) = serde_json::to_string(&resp) else {
                    break;
                };
                text.push('\n');
                if w.write_all(text.as_bytes()).await.is_err() {
                    break;
                }
            }
        });
    }
}

/// One request on a fresh connection to a plugin's socket.
pub async fn call(socket: &Path, method: &str, params: Value) -> Result<Value, RpcError> {
    let io = |e: std::io::Error| RpcError::internal(e.to_string());
    let stream = UnixStream::connect(socket).await.map_err(io)?;
    let (r, mut w) = stream.into_split();
    let mut text = serde_json::to_string(&Request::new(1, method, params))
        .map_err(|e| RpcError::internal(e.to_string()))?;
    text.push('\n');
    w.write_all(text.as_bytes()).await.map_err(io)?;
    let line = BufReader::new(r)
        .lines()
        .next_line()
        .await
        .map_err(io)?
        .ok_or_else(|| RpcError::internal("the plugin closed the connection"))?;
    serde_json::from_str::<Response>(&line)
        .map_err(|e| RpcError::internal(e.to_string()))?
        .into_result()
}

/// The error a handler returns for a method it does not have.
pub fn not_found(method: &str) -> RpcError {
    RpcError::new(METHOD_NOT_FOUND, format!("no method {method:?}"))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    struct Echo;
    impl Plugin for Echo {
        fn id(&self) -> &str {
            "echo"
        }
        fn version(&self) -> &str {
            "0.1.0"
        }
        fn handle<'a>(
            &'a self,
            method: &'a str,
            params: Value,
        ) -> BoxFuture<'a, Result<Value, RpcError>> {
            Box::pin(async move {
                match method {
                    "echo" => Ok(params),
                    "fail" => Err(RpcError::invalid_params("nope")),
                    m => Err(not_found(m)),
                }
            })
        }
    }

    #[tokio::test]
    async fn answers_info_echo_errors_and_unknown_methods() {
        let dir = std::env::temp_dir().join(format!("lf-sdk-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sock = dir.join("p.sock");
        let s = sock.clone();
        tokio::spawn(async move { serve(&s, Arc::new(Echo)).await });
        for _ in 0..50 {
            if sock.exists() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        let info = call(&sock, "plugin.info", Value::Null).await.unwrap();
        assert_eq!(info["id"], "echo");
        assert_eq!(
            call(&sock, "echo", serde_json::json!({"a": 1}))
                .await
                .unwrap()["a"],
            1
        );
        assert_eq!(
            call(&sock, "fail", Value::Null).await.unwrap_err().code,
            crate::rpc::INVALID_PARAMS
        );
        assert_eq!(
            call(&sock, "zzz", Value::Null).await.unwrap_err().code,
            METHOD_NOT_FOUND
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
