//! The health signals every network backend shares. After a change the machine
//! must still have what it had before it: an IPv4 default route, a default gateway
//! that answers, and a DNS resolver that answers. Only what worked before the
//! change is required afterwards, so a LAN-only box or an offline one is never
//! failed for lacking something it never had.
//!
//! Whether the panel itself is reachable is not checked here: if it is not, nobody
//! can confirm, and the confirmation window rolls the change back.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tokio::net::UdpSocket;
use tokio::process::Command;

use crate::apply::BoxFuture;

/// Where the kernel lists IPv4 routes.
pub const PROC_ROUTE: &str = "/proc/net/route";
/// Where the system lists its resolvers.
pub const RESOLV_CONF: &str = "/etc/resolv.conf";

const PROBE_TIMEOUT: Duration = Duration::from_secs(1);
/// More than a few resolvers only slow a failing check down.
const MAX_NAMESERVERS: usize = 3;

/// The gateway of each UP default route, as the kernel prints it.
/// Default routes have destination and mask 0.
fn default_routes(table: &str) -> impl Iterator<Item = u32> + '_ {
    table.lines().skip(1).filter_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        let up = f.len() > 7
            && f[1] == "00000000"
            && f[7] == "00000000"
            && u32::from_str_radix(f[3], 16).is_ok_and(|flags| flags & 1 == 1);
        if up {
            u32::from_str_radix(f[2], 16).ok()
        } else {
            None
        }
    })
}

pub fn has_default_route(table: &str) -> bool {
    default_routes(table).next().is_some()
}

/// The first default route's gateway; `None` for a link-only default (a tunnel).
// shortcut: the kernel prints the gateway in host byte order, read here as little
// endian; upgrade if Lanfold ever runs on a big-endian machine.
pub fn default_gateway(table: &str) -> Option<Ipv4Addr> {
    default_routes(table)
        .find(|g| *g != 0)
        .map(|g| Ipv4Addr::from(g.to_le_bytes()))
}

/// The `nameserver` lines of a `resolv.conf` (first few, IPv4 and IPv6).
pub fn nameservers(conf: &str) -> Vec<IpAddr> {
    conf.lines()
        .filter_map(|l| l.trim().strip_prefix("nameserver")?.trim().parse().ok())
        .take(MAX_NAMESERVERS)
        .collect()
}

/// How the gateway and the resolvers are asked. A trait so tests can script the answers.
pub trait Probes: Send + Sync {
    fn gateway_answers(&self, gateway: Ipv4Addr) -> BoxFuture<'_, bool>;
    /// Whether any of the resolvers answers.
    fn dns_answers<'a>(&'a self, servers: &'a [IpAddr]) -> BoxFuture<'a, bool>;
}

/// The real thing: `ping` for the gateway, one DNS query for the resolvers.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemProbes;

impl Probes for SystemProbes {
    fn gateway_answers(&self, gateway: Ipv4Addr) -> BoxFuture<'_, bool> {
        Box::pin(async move {
            // An argument array and a parsed address: nothing from outside reaches the command line.
            let child = Command::new("ping")
                .args(["-c", "1", "-W", "1", &gateway.to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .spawn();
            // No `ping` on the machine: the gateway cannot be asked, so it is never required.
            let Ok(mut child) = child else { return false };
            tokio::time::timeout(PROBE_TIMEOUT * 3, child.wait())
                .await
                .is_ok_and(|r| r.is_ok_and(|s| s.success()))
        })
    }

    fn dns_answers<'a>(&'a self, servers: &'a [IpAddr]) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            for s in servers {
                if ask(SocketAddr::new(*s, 53)).await {
                    return true;
                }
            }
            false
        })
    }
}

/// A query for the root's NS records: any resolver can answer it, and it needs no
/// name that might not exist. The question is only whether something answers.
const QUERY: [u8; 17] = [
    0x4c, 0x46, // id "LF"
    0x01, 0x00, // recursion desired
    0, 1, 0, 0, 0, 0, 0, 0, // one question
    0, // the root
    0, 2, // NS
    0, 1, // IN
];

fn is_reply(query: &[u8], packet: &[u8]) -> bool {
    packet.len() >= 12 && packet[..2] == query[..2] && packet[2] & 0x80 != 0
}

/// Any well-formed reply counts, an error code included: it shows the resolver is up.
async fn ask(server: SocketAddr) -> bool {
    ask_with(server, &QUERY).await
}

/// `ask` with a query of the caller's own (its first two bytes are the id the reply must echo).
pub async fn ask_with(server: SocketAddr, query: &[u8]) -> bool {
    let bind = if server.is_ipv4() {
        "0.0.0.0:0"
    } else {
        "[::]:0"
    };
    let Ok(sock) = UdpSocket::bind(bind).await else {
        return false;
    };
    if sock.connect(server).await.is_err() || sock.send(query).await.is_err() {
        return false;
    }
    let mut buf = [0u8; 512];
    matches!(
        tokio::time::timeout(PROBE_TIMEOUT, sock.recv(&mut buf)).await,
        Ok(Ok(n)) if is_reply(query, &buf[..n])
    )
}

/// Answers no to everything, so nothing is ever required of it.
#[derive(Debug, Clone, Copy)]
struct NoProbes;

impl Probes for NoProbes {
    fn gateway_answers(&self, _: Ipv4Addr) -> BoxFuture<'_, bool> {
        Box::pin(async { false })
    }
    fn dns_answers<'a>(&'a self, _: &'a [IpAddr]) -> BoxFuture<'a, bool> {
        Box::pin(async { false })
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct Had {
    route: bool,
    gateway: bool,
    dns: bool,
}

/// Remembers what the system had before an apply, and afterwards waits (DHCP takes a
/// moment) for it to come back.
pub struct NetworkHealth {
    route_table: PathBuf,
    resolv_conf: PathBuf,
    settle: Duration,
    probes: Arc<dyn Probes>,
    had: Mutex<Had>,
}

impl std::fmt::Debug for NetworkHealth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NetworkHealth").finish_non_exhaustive()
    }
}

impl NetworkHealth {
    /// This machine: the kernel's routes, `/etc/resolv.conf`, real probes.
    pub fn system(settle: Duration) -> Self {
        Self::with(
            PROC_ROUTE.into(),
            RESOLV_CONF.into(),
            settle,
            Arc::new(SystemProbes),
        )
    }

    /// Only the default route is checked. For tests that must not touch the network.
    pub fn route_only(route_table: PathBuf, settle: Duration) -> Self {
        Self::with(route_table, RESOLV_CONF.into(), settle, Arc::new(NoProbes))
    }

    pub fn with(
        route_table: PathBuf,
        resolv_conf: PathBuf,
        settle: Duration,
        probes: Arc<dyn Probes>,
    ) -> Self {
        Self {
            route_table,
            resolv_conf,
            settle,
            probes,
            had: Mutex::new(Had::default()),
        }
    }

    fn read(path: &PathBuf) -> String {
        std::fs::read_to_string(path).unwrap_or_default()
    }

    async fn dns(&self) -> bool {
        let servers = nameservers(&Self::read(&self.resolv_conf));
        !servers.is_empty() && self.probes.dns_answers(&servers).await
    }

    /// Call just before changing the system.
    pub async fn remember(&self) {
        let table = Self::read(&self.route_table);
        let gateway = match default_gateway(&table) {
            Some(g) => self.probes.gateway_answers(g).await,
            None => false,
        };
        let had = Had {
            route: has_default_route(&table),
            gateway,
            dns: self.dns().await,
        };
        *self
            .had
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = had;
    }

    /// What is missing now that was there before, if anything.
    async fn missing(&self, had: Had) -> Option<String> {
        let table = Self::read(&self.route_table);
        if had.route && !has_default_route(&table) {
            return Some("the system lost its default route".to_owned());
        }
        if had.gateway {
            match default_gateway(&table) {
                Some(g) if self.probes.gateway_answers(g).await => {}
                Some(g) => return Some(format!("the default gateway {g} stopped answering")),
                None => return Some("the system lost its default gateway".to_owned()),
            }
        }
        if had.dns && !self.dns().await {
            return Some("the DNS resolver stopped answering".to_owned());
        }
        None
    }

    /// Ok once everything that was there before is back, or the reason it is not
    /// after `settle`.
    pub async fn wait(&self) -> Result<(), String> {
        let had = *self
            .had
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let start = Instant::now();
        loop {
            let Some(why) = self.missing(had).await else {
                return Ok(());
            };
            if start.elapsed() >= self.settle {
                return Err(why);
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};

    use super::*;

    const HEAD: &str =
        "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT\n";
    const WITH_DEFAULT: &str = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT\n\
        eth0\t00000000\t0102A8C0\t0003\t0\t0\t0\t00000000\t0\t0\t0\n";
    const NO_DEFAULT: &str = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT\n\
        eth0\t0001A8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0\n";

    #[test]
    fn default_route_parsing_is_strict() {
        assert!(has_default_route(WITH_DEFAULT));
        assert!(!has_default_route(NO_DEFAULT));
        let down = WITH_DEFAULT.replace("0003", "0002");
        assert!(
            !has_default_route(&down),
            "a route that is not UP does not count"
        );
        assert!(!has_default_route(""));
    }

    #[test]
    fn the_gateway_is_the_default_routes_not_a_links() {
        assert_eq!(
            default_gateway(WITH_DEFAULT),
            Some("192.168.2.1".parse().unwrap())
        );
        assert_eq!(default_gateway(NO_DEFAULT), None);
        // A tunnel's default route has no gateway; the next one with one is used.
        let tunnel = format!(
            "{HEAD}ppp0\t00000000\t00000000\t0001\t0\t0\t0\t00000000\t0\t0\t0\n\
             eth0\t00000000\t0101A8C0\t0003\t0\t0\t10\t00000000\t0\t0\t0\n"
        );
        assert_eq!(
            default_gateway(&tunnel),
            Some("192.168.1.1".parse().unwrap())
        );
        assert!(has_default_route(&tunnel));
        assert_eq!(
            default_gateway(&format!(
                "{HEAD}ppp0\t00000000\t00000000\t0001\t0\t0\t0\t00000000\t0\t0\t0\n"
            )),
            None
        );
    }

    #[test]
    fn nameservers_come_from_resolv_conf_without_the_noise() {
        let conf = "# nameserver 9.9.9.9\nsearch lan\nnameserver 127.0.0.53\nnameserver\t2606:4700:4700::1111\n\
                    nameserver not-an-address\nnameserver 1.1.1.1\nnameserver 8.8.8.8\n";
        let got = nameservers(conf);
        assert_eq!(
            got,
            [
                "127.0.0.53".parse::<IpAddr>().unwrap(),
                "2606:4700:4700::1111".parse().unwrap(),
                "1.1.1.1".parse().unwrap()
            ],
            "comments and junk skipped, at most three"
        );
        assert!(nameservers("").is_empty());
    }

    #[tokio::test]
    async fn a_dns_reply_counts_whatever_its_code_and_silence_does_not() {
        assert!(!is_reply(&QUERY, &QUERY), "our own query is not a reply");
        let mut reply = QUERY[..12].to_vec();
        reply[2] |= 0x80;
        reply[3] = 0x02; // SERVFAIL
        assert!(is_reply(&QUERY, &reply));
        reply[0] = 0;
        assert!(!is_reply(&QUERY, &reply), "someone else's id");
        assert!(!is_reply(&QUERY, &[0x4c, 0x46, 0x80]));

        // A real exchange over loopback.
        let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let addr = server.local_addr().unwrap();
        tokio::spawn(async move {
            let mut buf = [0u8; 512];
            let (n, from) = server.recv_from(&mut buf).await.unwrap();
            assert_eq!(&buf[..n], &QUERY);
            let mut r = buf[..12].to_vec();
            r[2] |= 0x80;
            server.send_to(&r, from).await.unwrap();
        });
        assert!(ask(addr).await);

        // Nothing listening: refused at once, not after the timeout.
        let dead = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let addr = dead.local_addr().unwrap();
        drop(dead);
        assert!(!ask(addr).await);
    }

    /// Answers as scripted, and counts nothing else: no network is touched.
    struct Scripted {
        gateway: AtomicBool,
        dns: AtomicBool,
    }

    impl Probes for Scripted {
        fn gateway_answers(&self, _: Ipv4Addr) -> BoxFuture<'_, bool> {
            Box::pin(async { self.gateway.load(Ordering::Relaxed) })
        }
        fn dns_answers<'a>(&'a self, _: &'a [IpAddr]) -> BoxFuture<'a, bool> {
            Box::pin(async { self.dns.load(Ordering::Relaxed) })
        }
    }

    struct Rig {
        dir: PathBuf,
        probes: Arc<Scripted>,
        health: NetworkHealth,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn rig(routes: &str, resolv: &str) -> Rig {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "lf-health-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("route"), routes).unwrap();
        std::fs::write(dir.join("resolv.conf"), resolv).unwrap();
        let probes = Arc::new(Scripted {
            gateway: AtomicBool::new(true),
            dns: AtomicBool::new(true),
        });
        let health = NetworkHealth::with(
            dir.join("route"),
            dir.join("resolv.conf"),
            Duration::ZERO,
            probes.clone(),
        );
        Rig {
            dir,
            probes,
            health,
        }
    }

    const RESOLV: &str = "nameserver 192.168.2.1\n";

    #[tokio::test]
    async fn what_worked_before_must_work_after() {
        let r = rig(WITH_DEFAULT, RESOLV);
        r.health.remember().await;
        r.health.wait().await.unwrap();

        r.probes.dns.store(false, Ordering::Relaxed);
        assert_eq!(
            r.health.wait().await.unwrap_err(),
            "the DNS resolver stopped answering"
        );
        r.probes.dns.store(true, Ordering::Relaxed);
        r.probes.gateway.store(false, Ordering::Relaxed);
        assert_eq!(
            r.health.wait().await.unwrap_err(),
            "the default gateway 192.168.2.1 stopped answering"
        );
        r.probes.gateway.store(true, Ordering::Relaxed);
        std::fs::write(r.dir.join("route"), NO_DEFAULT).unwrap();
        assert_eq!(
            r.health.wait().await.unwrap_err(),
            "the system lost its default route"
        );
    }

    #[tokio::test]
    async fn what_was_never_there_is_never_required() {
        // Offline LAN box: a gateway that does not answer, no resolver, no default route.
        let r = rig(NO_DEFAULT, "");
        r.probes.gateway.store(false, Ordering::Relaxed);
        r.probes.dns.store(false, Ordering::Relaxed);
        r.health.remember().await;
        r.health.wait().await.unwrap();

        // A resolver that did not answer before is not required to answer after.
        let r = rig(WITH_DEFAULT, RESOLV);
        r.probes.dns.store(false, Ordering::Relaxed);
        r.health.remember().await;
        r.health.wait().await.unwrap();
    }

    #[tokio::test]
    async fn a_new_gateway_is_the_one_asked_after_the_change() {
        let r = rig(WITH_DEFAULT, RESOLV);
        r.health.remember().await;
        std::fs::write(
            r.dir.join("route"),
            WITH_DEFAULT.replace("0102A8C0", "0101A8C0"),
        )
        .unwrap();
        r.health.wait().await.unwrap();
    }

    /// This machine, asked for real (a `ping` and a DNS query; nothing is changed).
    /// `cargo test -p lanfold-core -- --ignored live_`
    #[tokio::test]
    #[ignore = "asks the real network"]
    async fn live_system_probes() {
        let h = NetworkHealth::system(Duration::ZERO);
        h.remember().await;
        eprintln!("had: {:?}", *h.had.lock().unwrap());
        h.wait().await.unwrap();
    }

    #[tokio::test]
    async fn route_only_checks_nothing_but_the_route() {
        let r = rig(WITH_DEFAULT, RESOLV);
        let h = NetworkHealth::route_only(r.dir.join("route"), Duration::ZERO);
        h.remember().await;
        h.wait().await.unwrap();
        std::fs::write(r.dir.join("route"), NO_DEFAULT).unwrap();
        assert!(h.wait().await.unwrap_err().contains("default route"));
    }
}
