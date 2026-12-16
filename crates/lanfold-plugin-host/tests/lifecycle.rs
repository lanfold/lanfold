//! The host against a real plugin process (`tests/fake_plugin.rs`).
#![allow(clippy::unwrap_used)]
#![cfg(unix)]

use std::path::{Path, PathBuf};

use lanfold_plugin_host::Host;
use serde_json::Value;

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("lf-host-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn install(host: &Host, id: &str, manifest: &str, with_bin: bool) {
    let d = host.plugins_dir.join(id);
    std::fs::create_dir_all(d.join("bin")).unwrap();
    std::fs::write(d.join("manifest.toml"), manifest).unwrap();
    if with_bin {
        std::fs::copy(
            env!("CARGO_BIN_EXE_lanfold-plugin-fake"),
            d.join("bin/lanfold-plugin-fake"),
        )
        .unwrap();
    }
}

const FAKE: &str = "id = \"fake\"\nname = \"Fake\"\nversion = \"0.1.0\"\nplugin_api = \"1\"\npublisher = \"t\"\nlicense = \"MIT\"\n";

#[tokio::test]
async fn lists_starts_calls_and_stops_a_plugin() {
    let root = tmp("ok");
    let host = Host {
        plugins_dir: root.join("plugins"),
        run_dir: root.join("run"),
        data_dir: root.join("data"),
        sandbox: None,
    };
    install(&host, "fake", FAKE, true);
    install(&host, "broken", "id = 3", false);
    install(&host, "liar", &FAKE.replace("\"fake\"", "\"other\""), false);

    let (ok, bad) = host.installed();
    assert_eq!(ok.len(), 1, "{bad:?}");
    assert_eq!(bad.len(), 2, "{bad:?}");

    let mut run = host.start(&ok[0]).await.unwrap();
    assert!(run.is_alive().await);
    assert_eq!(
        run.call("echo", serde_json::json!({"x": 1})).await.unwrap()["x"],
        1
    );
    let dd = run.call("data_dir", Value::Null).await.unwrap();
    assert!(
        dd.as_str().is_some_and(|d| Path::new(d).is_dir()),
        "storage = own makes a data directory"
    );
    assert!(run.call("nope", Value::Null).await.is_err());
    run.stop().await;
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn a_missing_binary_is_an_error_not_a_hang() {
    let root = tmp("nobin");
    let host = Host {
        plugins_dir: root.join("plugins"),
        run_dir: root.join("run"),
        data_dir: root.join("data"),
        sandbox: None,
    };
    install(&host, "fake", FAKE, false);
    let (ok, _) = host.installed();
    let err = host.start(&ok[0]).await.unwrap_err();
    assert!(err.contains("cannot start"), "{err}");
    let _ = std::fs::remove_dir_all(&root);
}
