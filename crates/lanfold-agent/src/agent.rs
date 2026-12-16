//! The agent's state and its read-only methods. Everything here only reads
//! the system: `/proc`, `/sys` and a few fixed read-only commands run with an
//! argument array (never through a shell).

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use lanfold_platform::{DbusStatus, InitSystem, PlatformInfo};
use lanfold_proto::api::{
    ActiveBackend, ApiError, BackendCategory, BackendMode, Candidate, CandidateState, Connections,
    Health, HostSummary, InterfaceView, LogLevel, LogLine, LogResult, MemoryEntry, MetricPoint,
    Overview, ProcessInfo, ProcessList, ProcessSummary, ServiceEntry, StorageEntry, TopProcess,
    Traffic, WanSummary, Wifi, Zone,
};
use lanfold_proto::rpc::{FirewallOp, LogQuery, MetricsQuery, Request, Response, method};
use lanfold_proto::time::rfc3339_utc;
use serde::Serialize;

use crate::parse::{self, CpuTimes, IpIface};

/// Points kept in memory: one hour at the sampling interval.
const RING: usize = 1800;
/// How often [`Agent::sample`] should be called.
pub const SAMPLE_EVERY: Duration = Duration::from_secs(2);
const IP_TTL: Duration = Duration::from_secs(4);
const LOG_STATS_TTL: Duration = Duration::from_secs(30);
const LOG_LINES_SHOWN: usize = 500;
const JOURNAL_FETCH: &str = "3000";
const PROCESSES_SHOWN: usize = 300;

#[derive(Debug, Clone, Copy, Default)]
struct CpuPct {
    total: f64,
    user: f64,
    sys: f64,
    iowait: f64,
}

#[derive(Debug, Clone, Default)]
struct LogStats {
    journal_b: u64,
    max_b: u64,
    volatile: bool,
    errors: u32,
    error_units: Vec<String>,
    warnings: u32,
    units: Vec<String>,
}

#[derive(Debug, Default)]
struct Sampler {
    prev_cpu: Option<CpuTimes>,
    cpu: CpuPct,
    prev_net: BTreeMap<String, (u64, u64)>,
    prev_at: Option<Instant>,
    rates: BTreeMap<String, Traffic>,
    ring: VecDeque<MetricPoint>,
    proc_prev_total: u64,
    proc_prev_ticks: HashMap<u32, u64>,
    ip: Option<(Instant, Vec<IpIface>)>,
    log_stats: Option<(Instant, LogStats)>,
}

/// Shared state of the agent; cheap to clone.
#[derive(Debug, Clone, Default)]
pub struct Agent {
    sampler: Arc<Mutex<Sampler>>,
    platform: Arc<Mutex<Option<Arc<PlatformInfo>>>>,
    /// The apply engine; without one the write methods answer "unavailable".
    pub(crate) engine: Option<Arc<lanfold_core::apply::Engine>>,
    /// Where audit notes from the web server go.
    pub(crate) audit: Option<Arc<dyn lanfold_core::audit::Audit>>,
    /// dnsmasq's lease file, for the active-leases list.
    pub(crate) leases: Option<std::path::PathBuf>,
    /// The uplinks the Multi-WAN monitor currently sees as working.
    pub(crate) wan_up: Option<WanUp>,
    /// Installed plugins, when the agent was started with `--plugins-dir`.
    pub(crate) plugins: Option<Arc<crate::plugins::Plugins>>,
    /// Scans for and joins Wi-Fi networks, when the agent was started with `--wifi-client`.
    pub(crate) wifi_client: Option<Arc<dyn lanfold_core::wifi::WifiClient>>,
}

#[derive(Clone)]
pub struct WanUp(pub Arc<dyn Fn() -> std::collections::BTreeSet<String> + Send + Sync>);

impl std::fmt::Debug for WanUp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("WanUp")
    }
}

fn read(path: &str) -> Option<String> {
    std::fs::read_to_string(path).ok()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0))
}

fn round1(x: f64) -> f64 {
    (x * 10.0).round() / 10.0
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Runs a read-only command and returns its stdout. `None` when it cannot be
/// started, times out, or prints nothing.
async fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let out = tokio::time::timeout(
        Duration::from_secs(8),
        tokio::process::Command::new(cmd)
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    (out.status.success() || !text.trim().is_empty()).then_some(text)
}

fn default_route() -> Option<String> {
    read("/proc/net/route").and_then(|s| parse::parse_default_route(&s))
}

fn operstate(iface: &str) -> String {
    read(&format!("/sys/class/net/{iface}/operstate"))
        .map_or_else(|| "unknown".to_owned(), |s| s.trim().to_owned())
}

fn page_size() -> u64 {
    static PAGE: OnceLock<u64> = OnceLock::new();
    *PAGE.get_or_init(|| {
        read("/proc/self/smaps")
            .and_then(|s| {
                s.lines()
                    .find(|l| l.starts_with("KernelPageSize:"))
                    .and_then(|l| l.split_whitespace().nth(1)?.parse::<u64>().ok())
            })
            .map_or(4096, |kb| kb * 1024)
    })
}

fn json<T: Serialize>(v: &T) -> Result<serde_json::Value, ApiError> {
    serde_json::to_value(v).map_err(|e| {
        ApiError::new("internal", "error.agent_unavailable").with_detail(e.to_string())
    })
}

impl Agent {
    pub fn new() -> Self {
        Self::default()
    }

    /// Enables the firewall methods, backed by this apply engine.
    #[must_use]
    pub fn with_engine(mut self, engine: Arc<lanfold_core::apply::Engine>) -> Self {
        self.engine = Some(engine);
        self
    }

    /// Lets the web server add its own entries (sign-ins, user changes) to the audit log.
    #[must_use]
    pub fn with_audit(mut self, audit: Arc<dyn lanfold_core::audit::Audit>) -> Self {
        self.audit = Some(audit);
        self
    }

    /// Joins Wi-Fi networks as a client.
    #[must_use]
    pub fn with_wifi_client(mut self, c: Arc<dyn lanfold_core::wifi::WifiClient>) -> Self {
        self.wifi_client = Some(c);
        self
    }

    /// The plugins the agent started.
    #[must_use]
    pub fn with_plugins(mut self, p: Arc<crate::plugins::Plugins>) -> Self {
        self.plugins = Some(p);
        self
    }

    /// Where the Multi-WAN status comes from.
    #[must_use]
    pub fn with_wan_up(mut self, f: WanUp) -> Self {
        self.wan_up = Some(f);
        self
    }

    /// Which uplinks work; empty without a Multi-WAN backend.
    fn wan_status(&self) -> Vec<String> {
        self.wan_up
            .as_ref()
            .map(|f| (f.0)().into_iter().collect())
            .unwrap_or_default()
    }

    /// Where the DHCP server keeps its leases.
    #[must_use]
    pub fn with_leases(mut self, path: std::path::PathBuf) -> Self {
        self.leases = Some(path);
        self
    }

    /// Active leases; none when there is no DHCP backend or no lease file yet.
    fn leases(&self) -> Vec<lanfold_proto::dhcp::Lease> {
        self.leases
            .as_ref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .map(|t| lanfold_proto::dhcp::parse_leases(&t))
            .unwrap_or_default()
    }

    pub fn engine(&self) -> Option<&Arc<lanfold_core::apply::Engine>> {
        self.engine.as_ref()
    }

    /// Detects the platform (reads files and asks D-Bus), off the async threads.
    pub async fn refresh_platform(&self) {
        if let Ok(info) = tokio::task::spawn_blocking(lanfold_platform::detect).await {
            *lock(&self.platform) = Some(Arc::new(info));
        }
    }

    async fn platform(&self) -> Arc<PlatformInfo> {
        if lock(&self.platform).is_none() {
            self.refresh_platform().await;
        }
        lock(&self.platform)
            .clone()
            .unwrap_or_else(|| Arc::new(lanfold_platform::Detector::live().detect()))
    }

    /// Takes one metrics sample. Call every [`SAMPLE_EVERY`].
    pub fn sample(&self) {
        let mut s = lock(&self.sampler);
        let now = Instant::now();

        if let Some((t, _)) = read("/proc/stat").and_then(|x| parse::parse_cpu_stat(&x)) {
            if let Some(p) = s.prev_cpu {
                let d = t.total().saturating_sub(p.total());
                if d > 0 {
                    let pct =
                        |a: u64, b: u64| round1(a.saturating_sub(b) as f64 * 100.0 / d as f64);
                    s.cpu = CpuPct {
                        total: pct(t.busy(), p.busy()),
                        user: pct(t.user + t.nice, p.user + p.nice),
                        sys: pct(t.system + t.irq + t.softirq, p.system + p.irq + p.softirq),
                        iowait: pct(t.iowait, p.iowait),
                    };
                }
            }
            s.prev_cpu = Some(t);
        }

        let net = read("/proc/net/dev")
            .map(|x| parse::parse_net_dev(&x))
            .unwrap_or_default();
        let dt = s
            .prev_at
            .map(|p| now.duration_since(p).as_secs_f64())
            .filter(|d| *d > 0.0);
        let mut traffic = BTreeMap::new();
        for (name, &(rx, tx)) in &net {
            if name == "lo" {
                continue;
            }
            let (prx, ptx) = s.prev_net.get(name).copied().unwrap_or((rx, tx));
            let bps = |cur: u64, prev: u64| {
                dt.map_or(0.0, |d| round1(cur.saturating_sub(prev) as f64 * 8.0 / d))
            };
            traffic.insert(
                name.clone(),
                Traffic {
                    rx: bps(rx, prx),
                    tx: bps(tx, ptx),
                },
            );
        }
        s.prev_net = net;
        s.prev_at = Some(now);
        s.rates = traffic.clone();

        let sockets = |files: &[&str]| -> u32 {
            files
                .iter()
                .filter_map(|f| read(f))
                .map(|c| parse::count_sockets(&c))
                .sum()
        };
        let (signal, noise) = read("/proc/net/wireless")
            .and_then(|x| parse::parse_wireless(&x))
            .map_or((0.0, 0.0), |(sig, noi)| {
                (sig, if noi > -255.0 { noi } else { 0.0 })
            });
        let point = MetricPoint {
            t: now_ms(),
            traffic,
            load: read("/proc/loadavg")
                .and_then(|x| parse::parse_loadavg(&x))
                .unwrap_or([0.0; 3]),
            conn: Connections {
                tcp: sockets(&["/proc/net/tcp", "/proc/net/tcp6"]),
                udp: sockets(&["/proc/net/udp", "/proc/net/udp6"]),
                other: 0,
            },
            wifi: Wifi {
                signal,
                noise,
                bitrate: 0.0,
            },
        };
        if s.ring.len() == RING {
            s.ring.pop_front();
        }
        s.ring.push_back(point);
    }

    /// The Wi-Fi interfaces and what they can do, from `iw`. Empty without `iw` or Wi-Fi.
    async fn wifi_radios(&self) -> Vec<lanfold_proto::wifi::Radio> {
        let Some(dev) = run("iw", &["dev"]).await else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for d in parse::parse_iw_dev(&dev) {
            let info = run("iw", &["phy", &d.phy, "info"])
                .await
                .unwrap_or_default();
            let (supports_ap, bands) = parse::parse_iw_phy(&info);
            out.push(lanfold_proto::wifi::Radio {
                interface: d.interface,
                phy: d.phy,
                mac: d.mac,
                mode: d.mode,
                supports_ap,
                bands,
            });
        }
        out
    }

    async fn ip_ifaces(&self) -> Vec<IpIface> {
        if let Some((at, v)) = &lock(&self.sampler).ip
            && at.elapsed() < IP_TTL
        {
            return v.clone();
        }
        let v = run("ip", &["-j", "addr"])
            .await
            .map(|o| parse::parse_ip_addr(&o))
            .unwrap_or_default();
        lock(&self.sampler).ip = Some((Instant::now(), v.clone()));
        v
    }

    /// Answers one request.
    pub async fn handle(&self, req: &Request) -> Response {
        let result = match req.method.as_str() {
            method::HOST => self.host().await.and_then(|v| json(&v)),
            method::OVERVIEW => self.overview().await.and_then(|v| json(&v)),
            method::PLATFORM => json(&*self.platform().await),
            method::BACKENDS => self.backends().await.and_then(|v| json(&v)),
            method::INTERFACES => self.interfaces().await.and_then(|v| json(&v)),
            method::LOGS => match serde_json::from_value::<LogQuery>(req.params.clone()) {
                Ok(q) => self.logs(&q).await.and_then(|v| json(&v)),
                Err(e) => Err(bad_params(&e)),
            },
            method::PROCESSES => self.processes().await.and_then(|v| json(&v)),
            method::AUDIT => {
                match serde_json::from_value::<lanfold_proto::api::AuditNote>(req.params.clone()) {
                    Ok(note) => {
                        self.audit_note(note);
                        json(&serde_json::json!({ "ok": true }))
                    }
                    Err(e) => Err(bad_params(&e)),
                }
            }
            method::FIREWALL => match serde_json::from_value::<FirewallOp>(req.params.clone()) {
                Ok(op) => self.changes("firewall", op).await,
                Err(e) => Err(bad_params(&e)),
            },
            method::NETWORK => match serde_json::from_value::<FirewallOp>(req.params.clone()) {
                Ok(op) => self.changes("network", op).await,
                Err(e) => Err(bad_params(&e)),
            },
            method::DHCP => match serde_json::from_value::<FirewallOp>(req.params.clone()) {
                Ok(op) => self.changes("dhcp", op).await,
                Err(e) => Err(bad_params(&e)),
            },
            method::DHCP_LEASES => json(&self.leases()),
            method::WIFI => match serde_json::from_value::<FirewallOp>(req.params.clone()) {
                Ok(op) => self.changes("wifi", op).await,
                Err(e) => Err(bad_params(&e)),
            },
            method::WAN => match serde_json::from_value::<FirewallOp>(req.params.clone()) {
                Ok(op) => self.changes("wan", op).await,
                Err(e) => Err(bad_params(&e)),
            },
            method::PLUGINS => match &self.plugins {
                Some(p) => Ok(p.list().await),
                None => Ok(serde_json::json!({"plugins": [], "problems": [], "dir": null})),
            },
            method::PLUGIN_CALL => {
                #[derive(serde::Deserialize)]
                struct Call {
                    id: String,
                    method: String,
                    #[serde(default)]
                    params: serde_json::Value,
                }
                match (
                    serde_json::from_value::<Call>(req.params.clone()),
                    &self.plugins,
                ) {
                    (Ok(c), Some(p)) => p.call(&c.id, &c.method, c.params).await,
                    (Ok(_), None) => Err(ApiError::new("unavailable", "error.agent_unavailable")
                        .with_detail("the agent was started without --plugins-dir")),
                    (Err(e), _) => Err(bad_params(&e)),
                }
            }
            method::WAN_STATUS => json(&self.wan_status()),
            method::WIFI_RADIOS => json(&self.wifi_radios().await),
            method::WIFI_SCAN => {
                #[derive(serde::Deserialize)]
                struct Q {
                    interface: String,
                }
                match (
                    serde_json::from_value::<Q>(req.params.clone()),
                    &self.wifi_client,
                ) {
                    (Ok(q), Some(c)) if lanfold_proto::network::is_ifname(&q.interface) => c
                        .scan(&q.interface)
                        .await
                        .map_err(wifi_failed)
                        .and_then(|s| json(&s)),
                    (Ok(_), Some(_)) => Err(bad_param("interface")),
                    (Ok(_), None) => Err(wifi_off()),
                    (Err(e), _) => Err(bad_params(&e)),
                }
            }
            method::WIFI_JOIN => {
                match (
                    serde_json::from_value::<lanfold_proto::wifi::JoinRequest>(req.params.clone()),
                    &self.wifi_client,
                ) {
                    (Ok(j), Some(c)) => match j.validate() {
                        Ok(()) => c
                            .join(&j)
                            .await
                            .map_err(wifi_failed)
                            .and_then(|()| json(&serde_json::json!({"ok": true}))),
                        Err(e) => {
                            Err(ApiError::new("bad_params", "error.not_found").with_detail(e))
                        }
                    },
                    (Ok(_), None) => Err(wifi_off()),
                    (Err(e), _) => Err(bad_params(&e)),
                }
            }
            method::METRICS => match serde_json::from_value::<MetricsQuery>(req.params.clone()) {
                Ok(q) => json(&self.metrics(q)),
                Err(e) => Err(bad_params(&e)),
            },
            _ => Err(ApiError::new("unknown_method", "error.not_found")),
        };
        match result {
            Ok(v) => Response::ok(req.id, v),
            Err(e) => Response::err(req.id, e),
        }
    }

    fn metrics(&self, q: MetricsQuery) -> Vec<MetricPoint> {
        let s = lock(&self.sampler);
        let mut v: Vec<MetricPoint> = s
            .ring
            .iter()
            .filter(|p| p.t > q.since_ms)
            .cloned()
            .collect();
        if v.len() > q.limit {
            v.drain(..v.len() - q.limit);
        }
        v
    }

    async fn host(&self) -> Result<HostSummary, ApiError> {
        let wan_if = default_route();
        let ip = self.ip_ifaces().await;
        let address = wan_if
            .as_deref()
            .and_then(|w| ip.iter().find(|i| i.name == w))
            .or_else(|| ip.iter().find(|i| i.name != "lo" && !i.ipv4.is_empty()))
            .and_then(|i| i.ipv4.first())
            .map(|a| a.split('/').next().unwrap_or(a).to_owned())
            .unwrap_or_default();
        let up = read("/proc/uptime")
            .and_then(|s| parse::parse_uptime(&s))
            .unwrap_or(0.0);
        let mem = read("/proc/meminfo")
            .map(|s| parse::parse_meminfo(&s))
            .unwrap_or_default();
        let now_s = i64::try_from(now_ms() / 1000).unwrap_or(0);
        let wan = match &wan_if {
            Some(n) => WanSummary {
                name: n.clone(),
                health: if operstate(n) == "up" {
                    Health::Ok
                } else {
                    Health::Bad
                },
            },
            None => WanSummary {
                name: "-".to_owned(),
                health: Health::Off,
            },
        };
        Ok(HostSummary {
            hostname: read("/proc/sys/kernel/hostname")
                .map(|s| s.trim().to_owned())
                .unwrap_or_default(),
            address,
            uptime_s: up as u64,
            boot_time: rfc3339_utc(now_s - up as i64),
            load: read("/proc/loadavg")
                .and_then(|s| parse::parse_loadavg(&s))
                .unwrap_or([0.0; 3]),
            cpu_percent: lock(&self.sampler).cpu.total,
            cpu_temp_c: read("/sys/class/thermal/thermal_zone0/temp")
                .and_then(|s| s.trim().parse::<f64>().ok())
                .map(|m| round1(m / 1000.0)),
            mem_total_b: mem.total,
            mem_used_b: mem.total.saturating_sub(mem.available),
            wan,
            unapplied: 0,
        })
    }

    async fn overview(&self) -> Result<Overview, ApiError> {
        let wan_if = default_route();
        let mem = read("/proc/meminfo")
            .map(|s| parse::parse_meminfo(&s))
            .unwrap_or_default();
        let entry = |key: &str, used: u64, total: u64| MemoryEntry {
            label_key: format!("overview.mem.{key}"),
            used_b: used,
            total_b: total,
        };
        let memory = vec![
            entry("available", mem.available, mem.total),
            entry("used", mem.total.saturating_sub(mem.available), mem.total),
            entry("buffered", mem.buffers, mem.total),
            entry("cached", mem.cached, mem.total),
            entry(
                "swap",
                mem.swap_total.saturating_sub(mem.swap_free),
                mem.swap_total,
            ),
        ];

        const REAL_FS: &[&str] = &[
            "ext2", "ext3", "ext4", "xfs", "btrfs", "f2fs", "vfat", "zfs", "ntfs", "exfat",
            "ubifs", "jffs2",
        ];
        let storage = run("df", &["-P", "-T", "-B1"])
            .await
            .map(|o| parse::parse_df(&o))
            .unwrap_or_default()
            .into_iter()
            .filter(|r| REAL_FS.contains(&r.fstype.as_str()))
            .map(|r| StorageEntry {
                device: format!(
                    "{} · {}",
                    r.device.rsplit('/').next().unwrap_or(&r.device),
                    r.fstype
                ),
                mount: r.mount,
                used_b: r.used,
                total_b: r.total,
            })
            .collect();

        let lan_clients = read("/proc/net/arp")
            .map(|s| parse::parse_arp(&s))
            .unwrap_or_default()
            .iter()
            .filter(|(_, dev, complete)| *complete && Some(dev) != wan_if.as_ref())
            .count();

        let rate = {
            let s = lock(&self.sampler);
            wan_if
                .as_ref()
                .and_then(|w| s.rates.get(w))
                .copied()
                .unwrap_or(Traffic { rx: 0.0, tx: 0.0 })
        };
        Ok(Overview {
            lan_clients: u32::try_from(lan_clients).unwrap_or(u32::MAX),
            lan_fixed: 0,
            wan_rx_bps: rate.rx,
            wan_tx_bps: rate.tx,
            wan_device: wan_if.unwrap_or_else(|| "-".to_owned()),
            memory,
            storage,
            services: self.services().await,
            leases: Vec::new(),
        })
    }

    /// Network-related services that exist on this machine.
    async fn services(&self) -> Vec<ServiceEntry> {
        const WATCH: &[&str] = &[
            "ssh",
            "sshd",
            "systemd-networkd",
            "NetworkManager",
            "systemd-resolved",
            "dnsmasq",
            "hostapd",
            "docker",
            "nftables",
            "chrony",
            "systemd-timesyncd",
        ];
        let Some(out) = run(
            "systemctl",
            &[
                "list-units",
                "--type=service",
                "--all",
                "--no-legend",
                "--plain",
                "--no-pager",
            ],
        )
        .await
        else {
            return Vec::new();
        };
        parse::parse_systemctl(&out)
            .into_iter()
            .filter(|r| r.load == "loaded" && WATCH.contains(&r.unit.as_str()))
            .map(|r| {
                let health = match r.active.as_str() {
                    "active" => Health::Ok,
                    "failed" => Health::Bad,
                    _ => Health::Off,
                };
                ServiceEntry {
                    name: r.unit,
                    health,
                    state: r.sub.clone(),
                    detail: r.active,
                }
            })
            .collect()
    }

    async fn interfaces(&self) -> Result<Vec<InterfaceView>, ApiError> {
        let platform = self.platform().await;
        let wan_if = default_route();
        let totals = read("/proc/net/dev")
            .map(|s| parse::parse_net_dev(&s))
            .unwrap_or_default();
        let managed_by = match &platform.dbus {
            DbusStatus::Available { services } => {
                let active = |n: &str| services.iter().any(|s| s.name == n && s.active);
                if active("org.freedesktop.NetworkManager") {
                    Some("NetworkManager")
                } else if active("org.freedesktop.network1") {
                    Some("systemd-networkd")
                } else {
                    None
                }
            }
            DbusStatus::Unavailable { .. } => None,
        };

        Ok(self
            .ip_ifaces()
            .await
            .into_iter()
            .filter(|i| i.name != "lo")
            .map(|i| {
                let kind = platform
                    .interfaces
                    .iter()
                    .find(|p| p.name == i.name)
                    .map(|p| p.kind);
                let zone = zone_of(&i.name, kind, wan_if.as_deref());
                let state = operstate(&i.name);
                let health = match state.as_str() {
                    "up" => Health::Ok,
                    "unknown" if !i.ipv4.is_empty() => Health::Ok,
                    "lowerlayerdown" | "notpresent" => Health::Bad,
                    _ => Health::Off,
                };
                let protocol =
                    if Path::new(&format!("/run/systemd/netif/leases/{}", i.ifindex)).exists() {
                        "dhcp"
                    } else if !i.ipv4.is_empty() {
                        "static"
                    } else {
                        "unmanaged"
                    };
                let (rx_b, tx_b) = totals.get(&i.name).copied().unwrap_or((0, 0));
                InterfaceView {
                    managed_by: (zone != Some(Zone::Docker))
                        .then_some(managed_by)
                        .flatten()
                        .map(str::to_owned),
                    device: i.name.clone(),
                    name: i.name,
                    zone,
                    protocol: protocol.to_owned(),
                    health,
                    uptime_s: None,
                    mac: i.mac,
                    rx_b,
                    tx_b,
                    ipv4: i.ipv4,
                    ipv6: i.ipv6,
                }
            })
            .collect())
    }

    async fn backends(&self) -> Result<Vec<BackendCategory>, ApiError> {
        let p = self.platform().await;
        let dbus_active = |n: &str| match &p.dbus {
            DbusStatus::Available { services } => services.iter().any(|s| s.name == n && s.active),
            DbusStatus::Unavailable { .. } => false,
        };
        let has_bin = |n: &str| p.binaries.iter().any(|b| b.name == n && b.path.is_some());
        let exists = |paths: &[&str]| paths.iter().any(|x| Path::new(x).exists());
        let module_ok = |n: &str| {
            p.kernel.modules.iter().any(|m| {
                m.name == n
                    && matches!(
                        m.state,
                        lanfold_platform::ModuleState::Loaded
                            | lanfold_platform::ModuleState::Builtin
                    )
            })
        };
        let services = self.services().await;
        let unit_active = |n: &str| {
            services
                .iter()
                .any(|s| s.name == n && s.health == Health::Ok)
        };
        let state = |active: bool, available: bool| {
            if active {
                CandidateState::Active
            } else if available {
                CandidateState::Available
            } else {
                CandidateState::Missing
            }
        };
        let mut out = Vec::new();
        let mut cat = |id: &str, cands: Vec<(&str, CandidateState)>| {
            let active = cands
                .iter()
                .find(|(_, s)| *s == CandidateState::Active)
                .map(|(n, _)| ActiveBackend {
                    name: (*n).to_owned(),
                    version: None,
                });
            let any_available = cands.iter().any(|(_, s)| *s != CandidateState::Missing);
            out.push(BackendCategory {
                id: id.to_owned(),
                health: if active.is_some() {
                    Health::Ok
                } else if any_available {
                    Health::Warn
                } else {
                    Health::Off
                },
                active,
                candidates: cands
                    .into_iter()
                    .map(|(name, state)| Candidate {
                        name: name.to_owned(),
                        state,
                    })
                    .collect(),
                mode: BackendMode::Auto,
            });
        };

        let nm_active = dbus_active("org.freedesktop.NetworkManager");
        let nd_active = dbus_active("org.freedesktop.network1");
        cat(
            "network",
            vec![
                (
                    "NetworkManager",
                    state(
                        nm_active,
                        exists(&["/usr/sbin/NetworkManager", "/usr/bin/NetworkManager"]),
                    ),
                ),
                (
                    "systemd-networkd",
                    state(
                        nd_active && !nm_active,
                        exists(&[
                            "/usr/lib/systemd/systemd-networkd",
                            "/lib/systemd/systemd-networkd",
                        ]),
                    ),
                ),
                ("netplan", state(false, has_bin("netplan"))),
                ("ifupdown", state(false, has_bin("ifup"))),
            ],
        );
        cat(
            "firewall",
            vec![
                (
                    "nftables",
                    state(has_bin("nft") && module_ok("nf_tables"), has_bin("nft")),
                ),
                ("iptables-nft", state(false, has_bin("iptables"))),
                ("iptables-legacy", state(false, has_bin("iptables-legacy"))),
            ],
        );
        cat(
            "dhcp_dns",
            vec![
                ("dnsmasq", state(unit_active("dnsmasq"), has_bin("dnsmasq"))),
                (
                    "systemd-resolved",
                    state(
                        dbus_active("org.freedesktop.resolve1"),
                        exists(&[
                            "/usr/lib/systemd/systemd-resolved",
                            "/lib/systemd/systemd-resolved",
                        ]),
                    ),
                ),
            ],
        );
        cat(
            "wifi_ap",
            vec![
                ("hostapd", state(unit_active("hostapd"), has_bin("hostapd"))),
                ("NetworkManager AP", state(false, nm_active)),
            ],
        );
        cat(
            "services",
            vec![
                ("systemd", state(p.init == InitSystem::Systemd, false)),
                (
                    "OpenRC",
                    state(p.init == InitSystem::Openrc, has_bin("rc-service")),
                ),
            ],
        );
        let pkg_active = ["apt", "dnf", "pacman", "apk"]
            .into_iter()
            .find(|b| has_bin(b));
        cat(
            "packages",
            ["apt", "dnf", "pacman", "apk"]
                .into_iter()
                .map(|b| (b, state(pkg_active == Some(b), false)))
                .collect(),
        );
        cat(
            "logs",
            vec![
                ("journald", state(exists(&["/run/systemd/journal"]), false)),
                (
                    "syslog files",
                    state(false, exists(&["/var/log/syslog", "/var/log/messages"])),
                ),
            ],
        );
        cat(
            "vpn",
            vec![(
                "WireGuard",
                state(false, module_ok("wireguard") || has_bin("wg")),
            )],
        );
        cat(
            "sensors",
            vec![
                ("hwmon", state(exists(&["/sys/class/hwmon"]), false)),
                (
                    "thermal zones",
                    state(exists(&["/sys/class/thermal/thermal_zone0"]), false),
                ),
            ],
        );
        Ok(out)
    }

    async fn log_stats(&self) -> LogStats {
        if let Some((at, s)) = &lock(&self.sampler).log_stats
            && at.elapsed() < LOG_STATS_TTL
        {
            return s.clone();
        }
        let boot = |prio: &'static str| async move {
            let out = run(
                "journalctl",
                &[
                    "-b",
                    "-p",
                    prio,
                    "-o",
                    "json",
                    "--no-pager",
                    "-q",
                    "-n",
                    "5000",
                ],
            )
            .await
            .unwrap_or_default();
            out.lines()
                .filter_map(parse::parse_journal_line)
                .map(|e| e.unit)
                .collect::<Vec<_>>()
        };
        let errors = boot("err").await;
        let warnings = boot("warning..warning").await;
        let mut error_units: Vec<String> = errors.clone();
        error_units.sort();
        error_units.dedup();

        let mut units: Vec<String> =
            run("journalctl", &["-F", "_SYSTEMD_UNIT", "--no-pager", "-q"])
                .await
                .unwrap_or_default()
                .lines()
                .filter_map(|l| l.trim().strip_suffix(".service").map(str::to_owned))
                .collect();
        units.sort();
        units.dedup();

        let fs_total = run("df", &["-P", "-T", "-B1", "/var/log"])
            .await
            .and_then(|o| parse::parse_df(&o).first().map(|r| r.total))
            .unwrap_or(0);
        // journald's default SystemMaxUse: 10% of the file system, at most 4 GiB.
        let max_b = (fs_total / 10).min(4 * 1024 * 1024 * 1024);
        let stats = LogStats {
            journal_b: run("journalctl", &["--disk-usage"])
                .await
                .and_then(|o| parse::parse_disk_usage(&o))
                .unwrap_or(0),
            max_b,
            volatile: !Path::new("/var/log/journal").exists(),
            errors: u32::try_from(errors.len()).unwrap_or(u32::MAX),
            error_units,
            warnings: u32::try_from(warnings.len()).unwrap_or(u32::MAX),
            units,
        };
        lock(&self.sampler).log_stats = Some((Instant::now(), stats.clone()));
        stats
    }

    async fn logs(&self, q: &LogQuery) -> Result<LogResult, ApiError> {
        let since = match q.range.as_str() {
            "15m" => "--since=-15min",
            "1h" => "--since=-1h",
            _ => return Err(bad_param("range")),
        };
        let mut args: Vec<String> = [
            "-o",
            "json",
            "--no-pager",
            "-q",
            "-r",
            "-n",
            JOURNAL_FETCH,
            since,
        ]
        .map(str::to_owned)
        .into();
        match q.source.as_str() {
            "system" => {}
            "kernel" => args.push("-k".to_owned()),
            "audit" => args.push("_TRANSPORT=audit".to_owned()),
            _ => return Err(bad_param("source")),
        }
        if !q.unit.is_empty() && q.unit != "all" {
            // Unit names come from the user: reject anything that is not a unit name.
            if !q
                .unit
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.@:\\".contains(&b))
            {
                return Err(bad_param("unit"));
            }
            args.push("-u".to_owned());
            args.push(q.unit.clone());
        }
        let prio = match q.level.as_str() {
            "err" => Some("3"),
            "warn" => Some("4"),
            "info" => Some("6"),
            "" | "all" | "debug" => None,
            _ => return Err(bad_param("level")),
        };
        if let Some(p) = prio {
            args.push("-p".to_owned());
            args.push(p.to_owned());
        }

        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let out = run("journalctl", &refs).await.ok_or_else(|| {
            ApiError::new("logs_unavailable", "error.agent_unavailable")
                .with_detail("journalctl could not be run")
        })?;
        let needle = q.q.to_lowercase();
        let matching: Vec<LogLine> = out
            .lines()
            .filter_map(parse::parse_journal_line)
            .filter(|e| {
                needle.is_empty()
                    || e.message.to_lowercase().contains(&needle)
                    || e.unit.to_lowercase().contains(&needle)
            })
            .map(|e| LogLine {
                ts: rfc3339_utc(i64::try_from(e.ts_us / 1_000_000).unwrap_or(0)),
                level: match e.priority {
                    0..=3 => LogLevel::Err,
                    4 => LogLevel::Warn,
                    5 | 6 => LogLevel::Info,
                    _ => LogLevel::Debug,
                },
                unit: e.unit,
                message: e.message,
            })
            .collect();
        let total = u32::try_from(matching.len()).unwrap_or(u32::MAX);
        let lines: Vec<LogLine> = matching.into_iter().take(LOG_LINES_SHOWN).collect();
        let stats = self.log_stats().await;
        Ok(LogResult {
            shown: u32::try_from(lines.len()).unwrap_or(u32::MAX),
            lines,
            total,
            units: stats.units,
            volatile: stats.volatile,
            max_b: stats.max_b,
            journal_b: stats.journal_b,
            errors_since_boot: stats.errors,
            error_units: stats.error_units,
            warnings_since_boot: stats.warnings,
        })
    }

    async fn processes(&self) -> Result<ProcessList, ApiError> {
        let this = self.clone();
        tokio::task::spawn_blocking(move || this.scan_processes())
            .await
            .map_err(|e| {
                ApiError::new("internal", "error.agent_unavailable").with_detail(e.to_string())
            })
    }

    fn scan_processes(&self) -> ProcessList {
        let (cpu_total, ncpu) = read("/proc/stat")
            .and_then(|s| parse::parse_cpu_stat(&s))
            .map_or((0, 1), |(t, n)| (t.total(), n));
        let mem_total = read("/proc/meminfo")
            .map(|s| parse::parse_meminfo(&s).total)
            .unwrap_or(0);
        let users = read("/etc/passwd")
            .map(|s| parse::parse_passwd(&s))
            .unwrap_or_default();
        let page = page_size();

        let mut s = lock(&self.sampler);
        let dtotal = cpu_total.saturating_sub(s.proc_prev_total) as f64;
        let mut ticks_now = HashMap::new();
        let (mut running, mut sleeping, mut threads) = (0u32, 0u32, 0u32);
        let mut list = Vec::new();
        for entry in std::fs::read_dir("/proc").into_iter().flatten().flatten() {
            let name = entry.file_name();
            let Some(pid) = name.to_str().and_then(|n| n.parse::<u32>().ok()) else {
                continue;
            };
            let dir = format!("/proc/{pid}");
            let Some(st) = read(&format!("{dir}/stat")).and_then(|x| parse::parse_proc_stat(&x))
            else {
                continue; // exited while scanning
            };
            match st.state {
                'R' => running += 1,
                'S' | 'D' | 'I' => sleeping += 1,
                _ => {}
            }
            threads += st.threads;
            let cpu = match (s.proc_prev_ticks.get(&pid), dtotal > 0.0) {
                (Some(prev), true) => {
                    round1(st.ticks.saturating_sub(*prev) as f64 / dtotal * 100.0 * ncpu as f64)
                }
                _ => 0.0,
            };
            ticks_now.insert(pid, st.ticks);
            let cmdline = std::fs::read(format!("{dir}/cmdline")).unwrap_or_default();
            let command = if cmdline.is_empty() {
                format!("[{}]", st.comm)
            } else {
                String::from_utf8_lossy(&cmdline)
                    .trim_end_matches('\0')
                    .replace('\0', " ")
                    .chars()
                    .take(160)
                    .collect()
            };
            list.push(ProcessInfo {
                pid,
                owner: owner_of(&dir, &users),
                command,
                cpu,
                mem: if mem_total > 0 {
                    round1(st.rss_pages as f64 * page as f64 * 100.0 / mem_total as f64)
                } else {
                    0.0
                },
            });
        }
        s.proc_prev_total = cpu_total;
        s.proc_prev_ticks = ticks_now;
        let cpu = s.cpu;
        drop(s);

        let count = u32::try_from(list.len()).unwrap_or(u32::MAX);
        list.sort_by(|a, b| b.cpu.total_cmp(&a.cpu).then(a.pid.cmp(&b.pid)));
        let top = list.first().map(|p| TopProcess {
            name: p
                .command
                .split_whitespace()
                .next()
                .unwrap_or("")
                .rsplit('/')
                .next()
                .unwrap_or("")
                .to_owned(),
            cpu: p.cpu,
            mem: p.mem,
        });
        list.truncate(PROCESSES_SHOWN);
        ProcessList {
            summary: ProcessSummary {
                cpu_percent: cpu.total,
                user: cpu.user,
                sys: cpu.sys,
                iowait: cpu.iowait,
                count,
                running,
                sleeping,
                threads,
                containers: 0,
                container_mem_b: 0,
                top,
            },
            processes: list,
        }
    }
}

#[cfg(unix)]
fn owner_of(dir: &str, users: &HashMap<u32, String>) -> String {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(dir).map(|m| m.uid()).map_or_else(
        |_| "?".to_owned(),
        |uid| users.get(&uid).cloned().unwrap_or_else(|| uid.to_string()),
    )
}

#[cfg(not(unix))]
fn owner_of(_dir: &str, _users: &HashMap<u32, String>) -> String {
    "?".to_owned()
}

fn bad_params(e: &serde_json::Error) -> ApiError {
    ApiError::new("bad_params", "error.not_found").with_detail(e.to_string())
}

fn wifi_failed(e: String) -> ApiError {
    ApiError::new("backend_failed", "error.backend_failed").with_detail(e)
}

fn wifi_off() -> ApiError {
    ApiError::new("agent_unavailable", "error.agent_unavailable")
        .with_detail("the agent was started without --wifi-client")
}

fn bad_param(name: &str) -> ApiError {
    ApiError::new("bad_params", "error.not_found").with_detail(format!("invalid parameter: {name}"))
}

fn zone_of(
    name: &str,
    kind: Option<lanfold_platform::InterfaceKind>,
    wan: Option<&str>,
) -> Option<Zone> {
    use lanfold_platform::InterfaceKind as K;
    if Some(name) == wan {
        Some(Zone::Wan)
    } else if name == "docker0" || name.starts_with("br-") || name.starts_with("veth") {
        Some(Zone::Docker)
    } else if matches!(kind, Some(K::Wireguard))
        || name.starts_with("tailscale")
        || name.starts_with("wg")
    {
        Some(Zone::Vpn)
    } else if matches!(
        kind,
        Some(K::Ethernet | K::Wireless | K::Bridge | K::Vlan | K::Bond)
    ) {
        Some(Zone::Lan)
    } else {
        None
    }
}
