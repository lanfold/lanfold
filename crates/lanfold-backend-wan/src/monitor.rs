//! Which WANs work. The monitor pings through each enabled WAN and, when the answer
//! changes (after `fail_count` bad or `recover_count` good rounds in a row), rewrites
//! the default routes. The applier shares its state, so a new configuration takes effect
//! at once and the monitor then keeps it right.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, MutexGuard};

use lanfold_core::cmd::Runner;
use lanfold_proto::wan::WanConfig;

use crate::routes::{PROTO, plan};

#[derive(Debug, Default)]
pub struct State {
    pub config: Option<WanConfig>,
    /// WANs believed to work. A WAN not yet probed counts as up, so a fresh
    /// configuration never starts with no route at all.
    pub up: BTreeSet<String>,
    /// Consecutive rounds that disagreed with `up`, per interface.
    streak: BTreeMap<String, u8>,
}

#[derive(Debug, Clone, Default)]
pub struct Shared(Arc<Mutex<State>>);

impl Shared {
    pub fn lock(&self) -> MutexGuard<'_, State> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Takes a new configuration; every enabled WAN starts as up.
    pub fn set(&self, c: Option<WanConfig>) {
        let mut s = self.lock();
        s.up = c
            .iter()
            .flat_map(|c| c.wans.iter())
            .filter(|w| w.enabled)
            .map(|w| w.interface.clone())
            .collect();
        s.streak.clear();
        s.config = c;
    }

    /// The interfaces currently believed up, for the status API.
    pub fn up(&self) -> BTreeSet<String> {
        self.lock().up.clone()
    }
}

/// Removes Lanfold's default routes, then installs the planned ones.
pub async fn reconcile(
    runner: &dyn Runner,
    c: Option<&WanConfig>,
    up: &BTreeSet<String>,
) -> Result<(), String> {
    let flush = runner
        .run("ip", &["-4", "route", "flush", "proto", PROTO])
        .await?;
    if !flush.success {
        return Err(format!(
            "could not clear Lanfold's routes: {}",
            flush.stderr.trim()
        ));
    }
    for args in c.map(|c| plan(c, up)).unwrap_or_default() {
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let out = runner.run("ip", &refs).await?;
        if !out.success {
            return Err(format!("ip {}: {}", args.join(" "), out.stderr.trim()));
        }
    }
    Ok(())
}

pub struct Monitor {
    shared: Shared,
    runner: Arc<dyn Runner>,
}

impl std::fmt::Debug for Monitor {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Monitor").finish_non_exhaustive()
    }
}

impl Monitor {
    pub fn new(shared: Shared, runner: Arc<dyn Runner>) -> Self {
        Self { shared, runner }
    }

    /// Whether any target answers through `interface`.
    async fn probe(&self, interface: &str, targets: &[std::net::Ipv4Addr]) -> bool {
        for t in targets {
            let t = t.to_string();
            let r = self
                .runner
                .run("ping", &["-n", "-c", "1", "-W", "1", "-I", interface, &t])
                .await;
            if r.is_ok_and(|o| o.success) {
                return true;
            }
        }
        false
    }

    /// One round: probe every enabled WAN, then rewrite the routes if any verdict changed.
    /// Returns whether the routes were rewritten.
    pub async fn tick(&self) -> Result<bool, String> {
        let Some(c) = self.shared.lock().config.clone() else {
            return Ok(false);
        };
        let mut seen = Vec::new();
        for w in c.wans.iter().filter(|w| w.enabled) {
            seen.push((
                w.interface.clone(),
                self.probe(&w.interface, &c.health.targets).await,
            ));
        }
        let changed = {
            let mut s = self.shared.lock();
            if s.config.as_ref() != Some(&c) {
                return Ok(false); // reconfigured while probing: the next round starts clean
            }
            let mut changed = false;
            for (iface, ok) in seen {
                let was_up = s.up.contains(&iface);
                if ok == was_up {
                    s.streak.remove(&iface);
                    continue;
                }
                let n = s.streak.entry(iface.clone()).or_insert(0);
                *n += 1;
                let need = if was_up {
                    c.health.fail_count
                } else {
                    c.health.recover_count
                };
                if *n >= need {
                    s.streak.remove(&iface);
                    if ok {
                        s.up.insert(iface)
                    } else {
                        s.up.remove(&iface)
                    };
                    changed = true;
                }
            }
            changed
        };
        if changed {
            let up = self.shared.up();
            reconcile(&*self.runner, Some(&c), &up).await?;
        }
        Ok(changed)
    }

    /// Runs forever; the interval is read from the configuration each round.
    pub async fn run(self) {
        loop {
            let secs = self
                .shared
                .lock()
                .config
                .as_ref()
                .map_or(5, |c| u64::from(c.health.interval_s));
            tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
            if let Err(e) = self.tick().await {
                eprintln!("lanfold-agent: multi-WAN: {e}");
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use lanfold_core::apply::BoxFuture;
    use lanfold_core::cmd::CmdOutput;
    use lanfold_proto::wan::{HealthCheck, Mode, Wan};
    use std::net::Ipv4Addr;

    /// Answers pings by interface, records every `ip` call.
    #[derive(Default)]
    struct Fake {
        dead: Mutex<BTreeSet<String>>,
        ip: Mutex<Vec<String>>,
    }
    impl Runner for Fake {
        fn run<'a>(
            &'a self,
            program: &'static str,
            args: &'a [&'a str],
        ) -> BoxFuture<'a, Result<CmdOutput, String>> {
            Box::pin(async move {
                let success = match program {
                    "ping" => {
                        let i = args.iter().position(|a| *a == "-I").unwrap();
                        !self.dead.lock().unwrap().contains(args[i + 1])
                    }
                    _ => {
                        self.ip.lock().unwrap().push(args.join(" "));
                        true
                    }
                };
                Ok(CmdOutput {
                    success,
                    stdout: String::new(),
                    stderr: String::new(),
                })
            })
        }
    }

    fn config() -> WanConfig {
        let w = |i: &str, g: u8, p: u8| Wan {
            interface: i.into(),
            gateway: Ipv4Addr::new(10, 0, g, 1),
            priority: p,
            weight: 50,
            enabled: true,
        };
        WanConfig {
            mode: Mode::Failover,
            wans: vec![w("a", 0, 1), w("b", 1, 2)],
            health: HealthCheck {
                targets: vec![Ipv4Addr::new(1, 1, 1, 1)],
                interval_s: 5,
                fail_count: 2,
                recover_count: 2,
            },
        }
    }

    #[tokio::test]
    async fn fails_over_after_enough_bad_rounds_and_comes_back() {
        let fake = Arc::new(Fake::default());
        let shared = Shared::default();
        shared.set(Some(config()));
        let m = Monitor::new(shared.clone(), fake.clone());

        assert!(
            !m.tick().await.unwrap(),
            "everything answers: nothing to change"
        );
        fake.dead.lock().unwrap().insert("a".into());
        assert!(!m.tick().await.unwrap(), "one bad round is not enough");
        assert!(m.tick().await.unwrap(), "the second one is");
        assert_eq!(shared.up(), BTreeSet::from(["b".to_owned()]));
        let last = fake.ip.lock().unwrap().last().cloned().unwrap();
        assert!(last.contains("dev b") && !last.contains("dev a"), "{last}");

        fake.dead.lock().unwrap().clear();
        assert!(!m.tick().await.unwrap());
        assert!(m.tick().await.unwrap());
        assert_eq!(shared.up().len(), 2);
    }

    #[tokio::test]
    async fn a_blip_between_good_rounds_resets_the_count() {
        let fake = Arc::new(Fake::default());
        let shared = Shared::default();
        shared.set(Some(config()));
        let m = Monitor::new(shared.clone(), fake.clone());
        fake.dead.lock().unwrap().insert("a".into());
        m.tick().await.unwrap();
        fake.dead.lock().unwrap().clear();
        m.tick().await.unwrap();
        fake.dead.lock().unwrap().insert("a".into());
        assert!(!m.tick().await.unwrap(), "the streak started over");
        assert_eq!(shared.up().len(), 2);
    }

    #[tokio::test]
    async fn no_configuration_does_nothing() {
        let fake = Arc::new(Fake::default());
        let m = Monitor::new(Shared::default(), fake.clone());
        assert!(!m.tick().await.unwrap());
        assert!(fake.ip.lock().unwrap().is_empty());
    }
}
