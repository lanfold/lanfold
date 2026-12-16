//! Parsers for `/proc`, `/sys` and command output. Pure functions over text so
//! they are unit-tested on any OS; the agent feeds them real files.

use std::collections::{BTreeMap, HashMap};

/// Jiffies from the aggregate `cpu` line of `/proc/stat`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CpuTimes {
    pub user: u64,
    pub nice: u64,
    pub system: u64,
    pub idle: u64,
    pub iowait: u64,
    pub irq: u64,
    pub softirq: u64,
    pub steal: u64,
}

impl CpuTimes {
    pub fn total(&self) -> u64 {
        self.user
            + self.nice
            + self.system
            + self.idle
            + self.iowait
            + self.irq
            + self.softirq
            + self.steal
    }

    pub fn busy(&self) -> u64 {
        self.total() - self.idle - self.iowait
    }
}

/// Aggregate CPU times and the number of CPUs.
pub fn parse_cpu_stat(s: &str) -> Option<(CpuTimes, usize)> {
    let mut total = None;
    let mut cpus = 0;
    for line in s.lines() {
        let mut f = line.split_whitespace();
        let Some(name) = f.next() else { continue };
        if name == "cpu" {
            let v: Vec<u64> = f.map(|x| x.parse().unwrap_or(0)).collect();
            let g = |i: usize| v.get(i).copied().unwrap_or(0);
            total = Some(CpuTimes {
                user: g(0),
                nice: g(1),
                system: g(2),
                idle: g(3),
                iowait: g(4),
                irq: g(5),
                softirq: g(6),
                steal: g(7),
            });
        } else if name.starts_with("cpu") && name[3..].bytes().all(|b| b.is_ascii_digit()) {
            cpus += 1;
        }
    }
    total.map(|t| (t, cpus.max(1)))
}

/// `/proc/meminfo`, in bytes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MemInfo {
    pub total: u64,
    pub available: u64,
    pub free: u64,
    pub buffers: u64,
    pub cached: u64,
    pub swap_total: u64,
    pub swap_free: u64,
}

pub fn parse_meminfo(s: &str) -> MemInfo {
    let mut m = MemInfo::default();
    for line in s.lines() {
        let Some((key, rest)) = line.split_once(':') else {
            continue;
        };
        let kb: u64 = rest
            .split_whitespace()
            .next()
            .and_then(|x| x.parse().ok())
            .unwrap_or(0);
        let bytes = kb * 1024;
        match key {
            "MemTotal" => m.total = bytes,
            "MemAvailable" => m.available = bytes,
            "MemFree" => m.free = bytes,
            "Buffers" => m.buffers = bytes,
            "Cached" => m.cached = bytes,
            "SwapTotal" => m.swap_total = bytes,
            "SwapFree" => m.swap_free = bytes,
            _ => {}
        }
    }
    if m.available == 0 {
        // Kernels before 3.14 have no MemAvailable.
        m.available = m.free + m.buffers + m.cached;
    }
    m
}

pub fn parse_loadavg(s: &str) -> Option<[f64; 3]> {
    let mut f = s.split_whitespace().map(|x| x.parse::<f64>());
    Some([f.next()?.ok()?, f.next()?.ok()?, f.next()?.ok()?])
}

pub fn parse_uptime(s: &str) -> Option<f64> {
    s.split_whitespace().next()?.parse().ok()
}

/// `/proc/net/dev`: interface name -> (rx bytes, tx bytes).
pub fn parse_net_dev(s: &str) -> BTreeMap<String, (u64, u64)> {
    s.lines()
        .filter_map(|line| {
            let (name, rest) = line.split_once(':')?;
            let f: Vec<u64> = rest
                .split_whitespace()
                .map(|x| x.parse().unwrap_or(0))
                .collect();
            Some((name.trim().to_owned(), (*f.first()?, *f.get(8)?)))
        })
        .collect()
}

/// `/proc/net/route`: the interface of the default route with the lowest metric.
pub fn parse_default_route(s: &str) -> Option<String> {
    s.lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split_whitespace().collect();
            // Iface Destination Gateway Flags RefCnt Use Metric Mask ...
            (f.get(1) == Some(&"00000000") && f.get(7) == Some(&"00000000")).then(|| {
                (
                    f.get(6).and_then(|m| m.parse::<u32>().ok()).unwrap_or(0),
                    f[0].to_owned(),
                )
            })
        })
        .min()
        .map(|(_, iface)| iface)
}

/// `/proc/net/wireless`: (signal dBm, noise dBm) of the first interface.
pub fn parse_wireless(s: &str) -> Option<(f64, f64)> {
    let line = s.lines().nth(2)?;
    let f: Vec<&str> = line.split_whitespace().collect();
    let num = |i: usize| f.get(i)?.trim_end_matches('.').parse::<f64>().ok();
    Some((num(3)?, num(4)?))
}

/// Sockets in `/proc/net/{tcp,udp,...}`: every line but the header.
pub fn count_sockets(s: &str) -> u32 {
    u32::try_from(s.lines().skip(1).filter(|l| !l.trim().is_empty()).count()).unwrap_or(u32::MAX)
}

/// `/proc/net/arp`: (ip, device, complete).
pub fn parse_arp(s: &str) -> Vec<(String, String, bool)> {
    s.lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split_whitespace().collect();
            // IP address, HW type, Flags, HW address, Mask, Device
            let flags = u32::from_str_radix(f.get(2)?.trim_start_matches("0x"), 16).ok()?;
            Some((
                (*f.first()?).to_owned(),
                (*f.get(5)?).to_owned(),
                flags & 2 != 0,
            ))
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DfRow {
    pub device: String,
    pub fstype: String,
    pub total: u64,
    pub used: u64,
    pub mount: String,
}

/// `df -P -T -B1`.
pub fn parse_df(s: &str) -> Vec<DfRow> {
    s.lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split_whitespace().collect();
            // Filesystem Type 1-blocks Used Available Capacity Mounted-on (may contain spaces)
            if f.len() < 7 {
                return None;
            }
            Some(DfRow {
                device: f[0].to_owned(),
                fstype: f[1].to_owned(),
                total: f[2].parse().ok()?,
                used: f[3].parse().ok()?,
                mount: f[6..].join(" "),
            })
        })
        .collect()
}

/// The fields of `/proc/<pid>/stat` the process list needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcStat {
    pub pid: u32,
    pub comm: String,
    pub state: char,
    pub ticks: u64,
    pub threads: u32,
    pub rss_pages: u64,
}

pub fn parse_proc_stat(s: &str) -> Option<ProcStat> {
    // `pid (comm) state ...`: comm may contain spaces and parentheses, so split
    // at the first '(' and the last ')'.
    let open = s.find('(')?;
    let close = s.rfind(')')?;
    let pid = s[..open].trim().parse().ok()?;
    let rest: Vec<&str> = s.get(close + 1..)?.split_whitespace().collect();
    // rest[0] is field 3 (state); utime is field 14, stime 15, num_threads 20, rss 24.
    let field = |n: usize| rest.get(n - 3)?.parse::<u64>().ok();
    Some(ProcStat {
        pid,
        comm: s[open + 1..close].to_owned(),
        state: rest.first()?.chars().next()?,
        ticks: field(14)? + field(15)?,
        threads: u32::try_from(field(20)?).unwrap_or(0),
        rss_pages: field(24)?,
    })
}

/// `/etc/passwd`: uid -> user name.
pub fn parse_passwd(s: &str) -> HashMap<u32, String> {
    s.lines()
        .filter_map(|line| {
            let mut f = line.split(':');
            let name = f.next()?;
            let uid = f.nth(1)?.parse().ok()?;
            Some((uid, name.to_owned()))
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct IpIface {
    pub ifindex: u32,
    pub name: String,
    pub mac: Option<String>,
    pub ipv4: Vec<String>,
    pub ipv6: Vec<String>,
}

/// `ip -j addr`. Link-local IPv6 addresses are left out.
pub fn parse_ip_addr(json: &str) -> Vec<IpIface> {
    let Ok(serde_json::Value::Array(list)) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|v| {
            let mut i = IpIface {
                ifindex: u32::try_from(v.get("ifindex")?.as_u64()?).ok()?,
                name: v.get("ifname")?.as_str()?.to_owned(),
                mac: v
                    .get("address")
                    .and_then(|a| a.as_str())
                    .filter(|a| *a != "00:00:00:00:00:00")
                    .map(str::to_owned),
                ..IpIface::default()
            };
            for a in v.get("addr_info")?.as_array()? {
                let (Some(local), Some(prefix)) = (
                    a.get("local").and_then(|x| x.as_str()),
                    a.get("prefixlen").and_then(|x| x.as_u64()),
                ) else {
                    continue;
                };
                match a.get("family").and_then(|x| x.as_str()) {
                    Some("inet") => i.ipv4.push(format!("{local}/{prefix}")),
                    Some("inet6") if a.get("scope").and_then(|x| x.as_str()) != Some("link") => {
                        i.ipv6.push(format!("{local}/{prefix}"));
                    }
                    _ => {}
                }
            }
            Some(i)
        })
        .collect()
}

/// One interface of `iw dev`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IwDev {
    pub phy: String,
    pub interface: String,
    pub mac: Option<String>,
    pub mode: String,
}

/// `iw dev`: `phy#1` blocks, each with `Interface`, `addr` and `type` lines.
pub fn parse_iw_dev(text: &str) -> Vec<IwDev> {
    let mut out: Vec<IwDev> = Vec::new();
    let mut phy = String::new();
    for l in text.lines() {
        let l = l.trim();
        if let Some(n) = l.strip_prefix("phy#") {
            phy = format!("phy{}", n.trim());
        } else if let Some(name) = l.strip_prefix("Interface ") {
            out.push(IwDev {
                phy: phy.clone(),
                interface: name.trim().to_owned(),
                mac: None,
                mode: "unknown".to_owned(),
            });
        } else if let Some(last) = out.last_mut() {
            if let Some(a) = l.strip_prefix("addr ") {
                last.mac = Some(a.trim().to_owned());
            } else if let Some(t) = l.strip_prefix("type ") {
                last.mode = t.trim().to_owned();
            }
        }
    }
    out
}

/// `iw phy <phy> info`: whether the card can be an access point, and which bands it has
/// (read from the channel frequencies it lists).
pub fn parse_iw_phy(text: &str) -> (bool, Vec<lanfold_proto::wifi::Band>) {
    use lanfold_proto::wifi::Band;
    let mut ap = false;
    let mut in_modes = false;
    let (mut g2, mut g5) = (false, false);
    for l in text.lines() {
        let t = l.trim();
        if t.starts_with("Supported interface modes") {
            in_modes = true;
        } else if in_modes && t.starts_with("* ") {
            ap |= t == "* AP";
        } else if !t.starts_with("* ") {
            in_modes = false;
        }
        if let Some(rest) = t.strip_prefix("* ")
            && let Some((mhz, _)) = rest.split_once(" MHz [")
            && let Ok(f) = mhz.trim().parse::<f64>()
        {
            g2 |= (2400.0..2500.0).contains(&f);
            g5 |= (5000.0..5900.0).contains(&f);
        }
    }
    let mut bands = Vec::new();
    if g2 {
        bands.push(Band::Ghz2);
    }
    if g5 {
        bands.push(Band::Ghz5);
    }
    (ap, bands)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceRow {
    pub unit: String,
    pub load: String,
    pub active: String,
    pub sub: String,
}

/// `systemctl list-units --type=service --all --no-legend --plain`.
pub fn parse_systemctl(s: &str) -> Vec<ServiceRow> {
    s.lines()
        .filter_map(|line| {
            let mut f = line.split_whitespace();
            let unit = f.next()?.strip_suffix(".service")?.to_owned();
            Some(ServiceRow {
                unit,
                load: f.next()?.to_owned(),
                active: f.next()?.to_owned(),
                sub: f.next()?.to_owned(),
            })
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JournalEntry {
    pub ts_us: u64,
    pub priority: u8,
    pub unit: String,
    pub message: String,
}

/// One line of `journalctl -o json`.
pub fn parse_journal_line(line: &str) -> Option<JournalEntry> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    let text = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_owned);
    let unit = text("_SYSTEMD_UNIT")
        .map(|u| u.strip_suffix(".service").unwrap_or(&u).to_owned())
        .or_else(|| text("SYSLOG_IDENTIFIER"))
        .or_else(|| text("_COMM"))
        .unwrap_or_default();
    Some(JournalEntry {
        ts_us: text("__REALTIME_TIMESTAMP")?.parse().ok()?,
        priority: text("PRIORITY").and_then(|p| p.parse().ok()).unwrap_or(6),
        unit,
        // Binary messages are arrays of bytes.
        message: text("MESSAGE").unwrap_or_else(|| "[binary data]".to_owned()),
    })
}

/// `journalctl --disk-usage`: "... take up 40.0M in the file system."
pub fn parse_disk_usage(s: &str) -> Option<u64> {
    let word = s.split_whitespace().rev().find(|w| {
        w.chars().next().is_some_and(|c| c.is_ascii_digit())
            && w.chars().last().is_some_and(char::is_alphabetic)
    })?;
    let (num, unit) = word.split_at(word.len() - 1);
    let n: f64 = num.parse().ok()?;
    let mult = match unit {
        "B" => 1.0,
        "K" => 1024.0,
        "M" => 1024.0 * 1024.0,
        "G" => 1024.0 * 1024.0 * 1024.0,
        "T" => 1024.0_f64.powi(4),
        _ => return None,
    };
    // Saturating float-to-int cast is what we want for an estimate.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Some((n * mult) as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_stat() {
        let s = "cpu  100 10 50 800 20 5 15 0 0 0\ncpu0 25 2 12 200 5 1 4 0 0 0\ncpu1 25 2 12 200 5 1 4 0 0 0\nintr 1\n";
        let (t, n) = parse_cpu_stat(s).expect("cpu line");
        assert_eq!(n, 2);
        assert_eq!(t.user, 100);
        assert_eq!(t.iowait, 20);
        assert_eq!(t.total(), 1000);
        assert_eq!(t.busy(), 180);
    }

    #[test]
    fn meminfo_and_load() {
        let m = parse_meminfo(
            "MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 600 kB\nBuffers: 50 kB\nCached: 200 kB\nSwapTotal: 10 kB\nSwapFree: 4 kB\n",
        );
        assert_eq!(
            (m.total, m.available, m.swap_total - m.swap_free),
            (1_024_000, 614_400, 6 * 1024)
        );
        let old =
            parse_meminfo("MemTotal: 1000 kB\nMemFree: 100 kB\nBuffers: 50 kB\nCached: 200 kB\n");
        assert_eq!(old.available, 350 * 1024);
        assert_eq!(
            parse_loadavg("0.42 0.38 0.31 1/230 999\n"),
            Some([0.42, 0.38, 0.31])
        );
        assert_eq!(parse_loadavg("garbage"), None);
        assert_eq!(parse_uptime("1234.56 4000.0\n"), Some(1234.56));
    }

    #[test]
    fn net_dev_and_route() {
        let dev = "Inter-|   Receive |  Transmit\n face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n    lo: 100 1 0 0 0 0 0 0 200 1 0 0 0 0 0 0\n  eth0: 5000 10 0 0 0 0 0 0 7000 9 0 0 0 0 0 0\n";
        let m = parse_net_dev(dev);
        assert_eq!(m.get("eth0"), Some(&(5000, 7000)));
        assert_eq!(m.len(), 2);
        let route = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\nwlan0\t00000000\t0102A8C0\t0003\t0\t0\t600\t00000000\neth0\t00000000\t0202A8C0\t0003\t0\t0\t100\t00000000\neth0\t0002A8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\n";
        assert_eq!(parse_default_route(route).as_deref(), Some("eth0"));
        assert_eq!(parse_default_route("Iface\tDestination\n"), None);
    }

    #[test]
    fn wireless_and_sockets() {
        let w = "Inter-| sta-|   Quality        |   Discarded packets               | Missed | WE\n face | tus | link level noise |  nwid  crypt   frag  retry   misc | beacon | 22\nwlan0: 0000   70.  -40.  -256        0      0      0      0      0        0\n";
        assert_eq!(parse_wireless(w), Some((-40.0, -256.0)));
        assert_eq!(parse_wireless("Inter-|\n face |\n"), None);
        assert_eq!(count_sockets("  sl  local\n  0: a\n  1: b\n"), 2);
    }

    #[test]
    fn arp_and_df() {
        let arp = "IP address       HW type     Flags       HW address            Mask     Device\n192.168.2.2      0x1         0x2         0c:ef:15:e5:a9:ad     *        eth0\n192.168.2.9      0x1         0x0         00:00:00:00:00:00     *        eth0\n";
        let a = parse_arp(arp);
        assert_eq!(a.len(), 2);
        assert!(a[0].2 && !a[1].2);
        let df = "Filesystem     Type     1-blocks       Used   Available Capacity Mounted on\n/dev/mmcblk0p2 ext4  30799015936 2455506944 27034906624       9% /\n/dev/x ext4 100 40 60 40% /mnt/my disk\n";
        let rows = parse_df(df);
        assert_eq!(
            rows[0],
            DfRow {
                device: "/dev/mmcblk0p2".into(),
                fstype: "ext4".into(),
                total: 30_799_015_936,
                used: 2_455_506_944,
                mount: "/".into()
            }
        );
        assert_eq!(rows[1].mount, "/mnt/my disk");
    }

    #[test]
    fn proc_stat_handles_odd_names() {
        let s = "42 (my (weird) proc) S 1 42 42 0 -1 4194560 100 0 0 0 150 50 0 0 20 0 3 0 12345 1000000 777 18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 0 0 0 0 0 0\n";
        let p = parse_proc_stat(s).expect("parsed");
        assert_eq!(p.pid, 42);
        assert_eq!(p.comm, "my (weird) proc");
        assert_eq!(p.state, 'S');
        assert_eq!(p.ticks, 200);
        assert_eq!(p.threads, 3);
        assert_eq!(p.rss_pages, 777);
        assert_eq!(parse_proc_stat("garbage"), None);
        let users = parse_passwd(
            "root:x:0:0:root:/root:/bin/bash\narmzi:x:1000:1000::/home/armzi:/bin/bash\n",
        );
        assert_eq!(users.get(&1000).map(String::as_str), Some("armzi"));
    }

    #[test]
    fn ip_addr_json() {
        let j = r#"[{"ifindex":2,"ifname":"eth0","address":"b8:27:eb:61:7d:e0","addr_info":[{"family":"inet","local":"192.168.2.150","prefixlen":24,"scope":"global"},{"family":"inet6","local":"fe80::ba27:ebff:fe61:7de0","prefixlen":64,"scope":"link"},{"family":"inet6","local":"2001:db8::1","prefixlen":64,"scope":"global"}]},{"ifindex":1,"ifname":"lo","address":"00:00:00:00:00:00","addr_info":[]}]"#;
        let v = parse_ip_addr(j);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0].ipv4, ["192.168.2.150/24"]);
        assert_eq!(v[0].ipv6, ["2001:db8::1/64"]);
        assert_eq!(v[0].mac.as_deref(), Some("b8:27:eb:61:7d:e0"));
        assert_eq!(v[1].mac, None);
        assert!(parse_ip_addr("not json").is_empty());
    }

    #[test]
    fn systemctl_and_journal() {
        let s = "ssh.service loaded active running OpenBSD Secure Shell server\napport.service loaded inactive dead Process error reports\nweird.timer loaded active waiting x\n";
        let v = parse_systemctl(s);
        assert_eq!(v.len(), 2);
        assert_eq!(
            (v[0].unit.as_str(), v[0].active.as_str(), v[0].sub.as_str()),
            ("ssh", "active", "running")
        );
        let line = r#"{"__REALTIME_TIMESTAMP":"1797262998000000","PRIORITY":"3","_SYSTEMD_UNIT":"ssh.service","MESSAGE":"boom"}"#;
        let e = parse_journal_line(line).expect("entry");
        assert_eq!(
            (e.ts_us, e.priority, e.unit.as_str(), e.message.as_str()),
            (1_797_262_998_000_000, 3, "ssh", "boom")
        );
        let bin = r#"{"__REALTIME_TIMESTAMP":"1","MESSAGE":[1,2,3],"SYSLOG_IDENTIFIER":"x"}"#;
        let e = parse_journal_line(bin).expect("entry");
        assert_eq!(
            (e.unit.as_str(), e.message.as_str(), e.priority),
            ("x", "[binary data]", 6)
        );
        assert_eq!(parse_journal_line("nope"), None);
        assert_eq!(
            parse_disk_usage("Archived and active journals take up 40.0M in the file system."),
            Some(40 * 1024 * 1024)
        );
        assert_eq!(parse_disk_usage("nothing"), None);
    }
}

/// The gid of a group in `/etc/group` text, by name or as a plain number.
pub fn parse_group(text: &str, group: &str) -> Option<u32> {
    if let Ok(gid) = group.parse::<u32>() {
        return Some(gid);
    }
    text.lines().find_map(|line| {
        let mut f = line.split(':');
        (f.next()? == group).then(|| f.nth(1)?.parse().ok())?
    })
}

#[cfg(test)]
mod group_tests {
    use super::parse_group;

    #[test]
    fn finds_a_group_by_name_or_number() {
        let text = "root:x:0:\nlanfold:x:996:armzi,www\nadm:x:4:syslog\n";
        assert_eq!(parse_group(text, "lanfold"), Some(996));
        assert_eq!(parse_group(text, "adm"), Some(4));
        assert_eq!(
            parse_group(text, "1234"),
            Some(1234),
            "a number is taken as the gid"
        );
        assert_eq!(parse_group(text, "nobody"), None);
        assert_eq!(parse_group(text, "lanf"), None, "no prefix matches");
        assert_eq!(parse_group("garbage\nbad:x:notanumber:\n", "bad"), None);
    }

    #[test]
    fn iw_dev_and_phy_output() {
        use crate::parse::{parse_iw_dev, parse_iw_phy};
        let dev = "phy#1\n\tInterface wlx1\n\t\tifindex 3\n\t\twdev 0x100000001\n\t\taddr f4:28:53:1e:94:aa\n\t\ttype managed\n\t\ttxpower 20.00 dBm\nphy#0\n\tInterface wlan0\n\t\ttype AP\n";
        let v = parse_iw_dev(dev);
        assert_eq!(v.len(), 2);
        assert_eq!(
            (
                v[0].phy.as_str(),
                v[0].interface.as_str(),
                v[0].mode.as_str()
            ),
            ("phy1", "wlx1", "managed")
        );
        assert_eq!(v[0].mac.as_deref(), Some("f4:28:53:1e:94:aa"));
        assert_eq!(
            (v[1].phy.as_str(), v[1].mode.as_str(), v[1].mac.clone()),
            ("phy0", "AP", None)
        );
        assert!(parse_iw_dev("").is_empty());

        let phy = "Wiphy phy1\n\tSupported interface modes:\n\t\t * IBSS\n\t\t * managed\n\t\t * AP\n\t\t * monitor\n\tBand 1:\n\t\tFrequencies:\n\t\t\t * 2412.0 MHz [1] (20.0 dBm)\n\tBand 2:\n\t\tFrequencies:\n\t\t\t * 5180.0 MHz [36] (20.0 dBm)\n\t\t\t * 5260.0 MHz [52] (20.0 dBm) (no IR)\n";
        use lanfold_proto::wifi::Band;
        assert_eq!(parse_iw_phy(phy), (true, vec![Band::Ghz2, Band::Ghz5]));
        let sta_only = "Wiphy phy2\n\tSupported interface modes:\n\t\t * managed\n\t\t * monitor\n\tBand 1:\n\t\t\t * 2412.0 MHz [1] (20.0 dBm)\n";
        assert_eq!(parse_iw_phy(sta_only), (false, vec![Band::Ghz2]));
    }
}
