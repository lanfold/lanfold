//! System bus probing. The live probe exists only on Linux; elsewhere (and in
//! fixtures) a static probe stands in.

use std::fmt::Debug;

/// Lists the names that currently have an owner on the system bus.
pub trait DbusProbe: Debug + Send + Sync {
    /// `Err` carries a human-readable reason the bus could not be queried.
    fn list_names(&self) -> Result<Vec<String>, String>;
}

/// A fixed answer: `None` means "no system bus".
#[derive(Debug, Clone)]
pub struct StaticDbus(pub Option<Vec<String>>);

impl DbusProbe for StaticDbus {
    fn list_names(&self) -> Result<Vec<String>, String> {
        self.0
            .clone()
            .ok_or_else(|| "no system bus in this environment".to_owned())
    }
}

/// The probe for the machine this process runs on.
pub fn system_probe() -> Box<dyn DbusProbe> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::SystemBus)
    }
    #[cfg(not(target_os = "linux"))]
    {
        Box::new(Unsupported)
    }
}

#[cfg(not(target_os = "linux"))]
#[derive(Debug)]
struct Unsupported;

#[cfg(not(target_os = "linux"))]
impl DbusProbe for Unsupported {
    fn list_names(&self) -> Result<Vec<String>, String> {
        Err("D-Bus probing is only supported on Linux".to_owned())
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::DbusProbe;

    #[derive(Debug)]
    pub(super) struct SystemBus;

    impl DbusProbe for SystemBus {
        fn list_names(&self) -> Result<Vec<String>, String> {
            // Synchronous on purpose: detection runs from the CLI and at agent
            // start-up. The async agent must call this off its runtime threads
            // (e.g. `spawn_blocking`), see `zbus::block_on` docs.
            zbus::block_on(async {
                let conn = zbus::Connection::system()
                    .await
                    .map_err(|e| format!("cannot connect to the system bus: {e}"))?;
                let proxy = zbus::fdo::DBusProxy::new(&conn)
                    .await
                    .map_err(|e| format!("cannot create the D-Bus proxy: {e}"))?;
                let names = proxy
                    .list_names()
                    .await
                    .map_err(|e| format!("ListNames failed: {e}"))?;
                Ok(names.into_iter().map(|n| n.to_string()).collect())
            })
        }
    }
}
