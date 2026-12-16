//! A tiny plugin for the host's tests: `--socket PATH --data-dir DIR`, answers `echo` and `data_dir`.
use std::path::PathBuf;
use std::sync::Arc;

use lanfold_plugin_sdk::{BoxFuture, Plugin, RpcError, not_found, serve};
use serde_json::{Value, json};

struct Fake(String);
impl Plugin for Fake {
    fn id(&self) -> &str {
        "fake"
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
                "data_dir" => Ok(json!(self.0)),
                m => Err(not_found(m)),
            }
        })
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut args = std::env::args().skip(1);
    let (mut socket, mut data) = (PathBuf::new(), String::new());
    while let Some(a) = args.next() {
        match a.as_str() {
            "--socket" => socket = args.next().unwrap_or_default().into(),
            "--data-dir" => data = args.next().unwrap_or_default(),
            _ => {}
        }
    }
    let _ = serve(&socket, Arc::new(Fake(data))).await;
}
