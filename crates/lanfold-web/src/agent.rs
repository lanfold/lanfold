//! The web server's view of the agent: a trait so the HTTP layer can be tested
//! against a fake, and the real client for the agent's unix socket.

use futures_util::future::BoxFuture;
use lanfold_proto::api::ApiError;
use serde_json::Value;

pub fn unavailable() -> ApiError {
    ApiError::new("agent_unavailable", "error.agent_unavailable")
}

pub trait AgentApi: Send + Sync + 'static {
    /// Calls an agent method and returns its `result`, or the agent's error.
    fn call(&self, method: &str, params: Value) -> BoxFuture<'static, Result<Value, ApiError>>;
}

#[cfg(unix)]
pub use unix::UnixAgent;

#[cfg(unix)]
mod unix {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;

    use futures_util::future::BoxFuture;
    use lanfold_proto::api::ApiError;
    use lanfold_proto::rpc::{Request, Response};
    use serde_json::Value;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::UnixStream;

    use super::{AgentApi, unavailable};

    const TIMEOUT: Duration = Duration::from_secs(20);

    /// Talks to `lanfold-agent` over its socket, one connection per call.
    #[derive(Debug)]
    pub struct UnixAgent {
        path: PathBuf,
        next_id: AtomicU64,
    }

    impl UnixAgent {
        pub fn new(path: impl Into<PathBuf>) -> Self {
            Self {
                path: path.into(),
                next_id: AtomicU64::new(1),
            }
        }
    }

    async fn exchange(path: PathBuf, req: Request) -> std::io::Result<Response> {
        let stream = UnixStream::connect(path).await?;
        let (read, mut write) = stream.into_split();
        let mut line = serde_json::to_vec(&req).map_err(std::io::Error::other)?;
        line.push(b'\n');
        write.write_all(&line).await?;
        let mut reply = String::new();
        BufReader::new(read).read_line(&mut reply).await?;
        serde_json::from_str(&reply).map_err(std::io::Error::other)
    }

    impl AgentApi for UnixAgent {
        fn call(&self, method: &str, params: Value) -> BoxFuture<'static, Result<Value, ApiError>> {
            let req = Request {
                id: self.next_id.fetch_add(1, Ordering::Relaxed),
                method: method.to_owned(),
                params,
            };
            let path = self.path.clone();
            Box::pin(async move {
                let id = req.id;
                match tokio::time::timeout(TIMEOUT, exchange(path, req)).await {
                    Ok(Ok(resp)) if resp.id == id => match (resp.result, resp.error) {
                        (_, Some(e)) => Err(e),
                        (Some(v), None) => Ok(v),
                        (None, None) => Err(unavailable()),
                    },
                    _ => Err(unavailable()),
                }
            })
        }
    }
}
