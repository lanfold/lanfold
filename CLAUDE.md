# Lanfold core (`lanfold/lanfold`) — Project brief สำหรับ Claude Code

> Brief ของ repo core · repo อื่นมี CLAUDE.md ของตัวเอง: `plugin-template`, `plugin-workflows`, `catalog` (ดูข้อ 9)
> ตอบผู้ใช้เป็นภาษาไทย (ศัพท์เทคนิค ชื่อ crate/function ใช้อังกฤษได้)
> โค้ด, comment, commit message, ชื่อไฟล์ และเอกสารใน `docs/` เขียนเป็นภาษาอังกฤษ

---

## 1. Lanfold คืออะไร

Web control panel สำหรับเครื่อง Linux ที่ทำหน้าที่ **router / gateway / container host**
ให้ประสบการณ์แบบ OpenWrt LuCI (ละเอียด ครบ ทุกค่าตั้งได้จากหน้าเว็บ) แต่รันบน **Linux distro ทั่วไป** แทน OpenWrt

- กลุ่มผู้ใช้: homelab, หอพัก/คอนโด, ออฟฟิศเล็ก, edge box, คนที่ดูแลหลายเครื่อง (Fleet)
- ฮาร์ดแวร์: อะไรก็ได้ที่รัน Linux — mini PC x86, SBC (Raspberry Pi, Rock, Orange Pi), VM, VPS
- **ไม่ผูกกับ distro, network stack, init system, package manager, container runtime หรือบอร์ดตัวไหน**

### Non-goals (อย่าทำ)
- ไม่ทำ distro ของตัวเอง ไม่แทนที่ OpenWrt บน router สำเร็จรูป
- ไม่เขียน network stack / DHCP server / firewall เอง — **คุม** ของที่มีอยู่แล้วในระบบ
- ไม่ลบหรือเขียนทับ config ที่ผู้ใช้ทำเองนอก Lanfold โดยไม่ถาม (ต้อง import หรือแจ้งเตือน)
- ไม่ต้องการ internet/cloud เพื่อทำงาน (ทุกอย่างทำงาน offline ได้)

---

## 2. หลักการออกแบบ (ห้ามละเมิด)

1. **Distro-agnostic**: ห้าม hardcode distro, path เฉพาะ distro, ชื่อ interface (`eth0`, `wlan1`), ชื่อ service หรือคำสั่งเฉพาะ distro ในโค้ดนอก backend
2. **Detect, don't assume**: เลือก backend จากการตรวจเครื่องตอนรัน (`/etc/os-release`, D-Bus service ที่ active, binary ใน `PATH`, kernel module, `/sys`)
3. **Capability-driven UI**: ทุก backend ประกาศ capability ที่ตัวเองทำได้ · UI ซ่อน/disable สิ่งที่ทำไม่ได้พร้อมบอกเหตุผล และวิธีแก้ (เช่น "ติดตั้ง hostapd") · **ห้าม crash หรือโชว์ปุ่มที่กดแล้ว error**
4. **Override ได้เสมอ**: ผู้ใช้เลือก backend เองได้ใน `/etc/lanfold/lanfold.toml` และหน้า ระบบ → Backends
5. **Safe apply**: ทุกการเปลี่ยนที่กระทบ network ต้องผ่าน apply-with-rollback (ดูข้อ 7)
6. **Least privilege**: web server ไม่รันเป็น root · งาน privileged อยู่ใน agent แยก process
7. **Single static binary ต่อ component** (musl) ติดตั้งง่ายบนทุก distro · มี native package ด้วย
8. **Single source of truth**: Lanfold เก็บ desired state ของตัวเอง (`/etc/lanfold/state/`) แล้ว render ลง backend · อ่าน actual state กลับมาเทียบ (drift detection)

---

## 3. Design (spec ของ UI)

UI ออกแบบเสร็จแล้ว ใช้เป็น spec — **ทำตามนี้ ไม่ต้องคิด layout ใหม่**

- Design canvas (63 หน้า): https://claude.ai/artifact/AXbGJqqLnWHrRxCSThH18b
- Design System (tokens, components, README): https://claude.ai/artifact/KfdbgfDEAKy2B7P2sPS52Y

> Claude Code เปิดลิงก์ claude.ai ไม่ได้ — ผู้ใช้จะ export ไฟล์ไว้ที่ `design/` ใน repo
> (`design/canvas/*.dc.html`, `design/system/tokens.json`, `design/system/components/**`)
> ถ้ายังไม่มีโฟลเดอร์นี้ ให้ถามผู้ใช้ก่อนเริ่มทำ frontend

### Visual
- shadcn/ui สี neutral · ฟอนต์ Geist + IBM Plex Sans Thai + Geist Mono
- ความหนาแน่นข้อมูลระดับ LuCI (ตาราง, tabs, ฟอร์มยาว) · dark mode · mobile layout (390px)
- CSS class prefix `lf-` · design token ใช้จาก `tokens.json` (light/dark)

### Information architecture (sidebar)
| กลุ่ม | หน้า |
|---|---|
| Fleet | Fleet (หลายเครื่อง) |
| สถานะ | Overview, Graphs (realtime), Bandwidth, Routes & ARP, System log, Processes |
| เครือข่าย | Interfaces, Multi-WAN, Devices, Wireless, Guest & VLAN, DHCP & DNS, IPv6, Firewall, SQM/QoS, Diagnostics |
| Plugins | แสดงเฉพาะ plugin ที่ติดตั้งและเปิดอยู่ (ในตัวอย่าง: Captive portal, Cloudflare Tunnel, DNS filtering, WireGuard VPN, DDNS & UPnP, Notifications) |
| ระบบ | System, **Backends**, Administration, Users & roles, ภาษา & รูปแบบ, Plugins, Startup & Tasks, Terminal, Software, Audit log, Backup/Reboot |
| ครั้งแรก | Setup wizard 6 ขั้น (ขั้นแรกแสดงผล "ตรวจระบบ"), First-run, Login |

### พฤติกรรม UI ที่ต้องมี
- **Savebar**: แก้แล้วยังไม่ apply → แถบล่าง "รีเซ็ต / บันทึก / บันทึก & Apply" + badge "ยังไม่ apply N รายการ" ที่ sidebar
- **Apply with rollback**: modal นับถอยหลัง 90 วิ ถ้าผู้ใช้ไม่กด "ยืนยัน" (หรือเชื่อมต่อกลับมาไม่ได้) ระบบ rollback เอง
- **Command palette** ⌘K: ค้นหน้า, ค้น device/IP/MAC, สั่งงาน (restart service, reboot)
- **i18n**: ไทย/อังกฤษ สลับได้ทันที · ไทยใช้ พ.ศ. · รูปแบบวัน/เลข/หน่วยตาม locale
- **States**: loading skeleton, empty state, error พร้อมปุ่ม retry, offline banner, permission denied
- **Realtime**: กราฟ traffic/CPU/ผู้ใช้ online ผ่าน WebSocket/SSE

---

## 4. Platform abstraction (หัวใจของโปรเจกต์)

### 4.1 Detection
crate `lanfold-platform` ตรวจสิ่งเหล่านี้แล้วคืน `PlatformInfo`:

- OS: `/etc/os-release` (`ID`, `ID_LIKE`, `VERSION_ID`, `PRETTY_NAME`)
- Arch + libc: `uname`, ตรวจ glibc/musl
- Init: PID 1 (`/proc/1/comm`) → systemd / openrc / อื่นๆ
- D-Bus services ที่ active: `org.freedesktop.NetworkManager`, `org.freedesktop.network1`, `org.freedesktop.resolve1`
- Binaries: `nft`, `iptables`, `iptables-legacy`, `dnsmasq`, `hostapd`, `wg`, `tailscale`, `cloudflared`, `docker`, `podman`, `apt`, `dnf`, `pacman`, `apk`, `netplan`, `ifup`
- Kernel: modules (`wireguard`, `sch_cake`, `nf_tables`), `/sys/class/net/*` (type, driver, wireless)
- **Board profile**: `/proc/device-tree/model`, DMI (`/sys/class/dmi/id/*`) → `rpi4`, `rpi5`, `generic-x86`, ... (เปิดฟีเจอร์ hardware เฉพาะบอร์ด เช่น LED, พัดลม, `config.txt`, throttling)

ผลการตรวจ cache ไว้ และตรวจใหม่: ตอนบูต · เมื่อกด "ตรวจระบบใหม่" · เมื่อมีการติดตั้ง/ลบ package

### 4.2 Backend traits
ทุกหมวดเป็น trait + `Capabilities` struct · ตัวอย่าง (เป็นแนวทาง ปรับได้):

```rust
#[async_trait]
pub trait NetworkBackend: Send + Sync {
    fn id(&self) -> &'static str;                 // "networkmanager"
    fn capabilities(&self) -> NetCaps;            // vlan, bridge, wifi_client, ap, wwan, ...
    async fn read(&self) -> Result<NetState>;      // actual state
    async fn plan(&self, desired: &NetConfig) -> Result<Plan>;   // diff เป็นขั้นตอน อ่านได้
    async fn apply(&self, plan: &Plan) -> Result<ApplyHandle>;
    async fn rollback(&self, h: ApplyHandle) -> Result<()>;
    async fn import_existing(&self) -> Result<NetConfig>;        // ดึง config ที่มีอยู่เข้ามา
}
```

| หมวด (trait) | Backends ที่ต้องรองรับ | หมายเหตุ |
|---|---|---|
| `NetworkBackend` | NetworkManager (D-Bus via `zbus`) · systemd-networkd (ไฟล์ `.network/.netdev` + D-Bus) · netplan (render YAML → `netplan generate/apply`) · ifupdown / ifupdown-ng | ลำดับ auto: ใช้ตัวที่ **active อยู่** ก่อน ไม่ใช่ตัวที่ติดตั้งไว้ |
| `FirewallBackend` | nftables (`nft -j`, table ของตัวเอง `inet lanfold`) · iptables-nft · iptables-legacy | **ห้ามแตะ table/chain ของคนอื่น** (เช่น Docker, Tailscale) อยู่ร่วมกันให้ได้ |
| `DhcpDnsBackend` | dnsmasq (instance ของ Lanfold เอง) · NetworkManager shared mode · systemd-networkd DHCPServer · systemd-resolved (DNS) · kea (optional) | ระวังชน port 53 กับ systemd-resolved stub |
| `WifiApBackend` | hostapd · NetworkManager AP mode | NM AP: 1 SSID/radio → แจ้งข้อจำกัดใน UI |
| `ServiceManager` | systemd (D-Bus) · OpenRC (`rc-service`, `rc-update`) | |
| `PackageManager` | apt · dnf · pacman · apk | list upgradable, install, remove, security flag (ถ้ามี) |
| `LogSource` | journald (`sd-journal` / `journalctl -o json`) · `/var/log/*` | filter, follow |
| `VpnBackend` | WireGuard kernel · wireguard-go | |
| `Sensors` | hwmon · thermal_zone · board-specific (rpi firmware) | |
| `Qos` | tc + CAKE · fq_codel fallback | |
| Integrations | Tailscale (LocalAPI unix socket) และ cloudflared — เป็น plugin แยกทั้งคู่ | |

กติกา:
- ถ้ามีหลายตัวที่ใช้ได้ → เลือกตามลำดับความสำคัญใน config, default = ตัวที่ active อยู่ในระบบ
- ถ้า**ไม่มี** backend ในหมวดนั้น → หมวดนั้น `Unavailable { reason, fix_hint }` และ UI ซ่อน/disable
- การ **เปลี่ยน** network backend = migration: export desired state → render ลง backend ใหม่ → disable ตัวเก่า → apply with rollback

### 4.3 Distros ที่ต้องทดสอบใน CI (container + บางส่วนใน VM)
| Distro | Network ปกติ | Init | Pkg |
|---|---|---|---|
| Debian 12, 13 / Raspberry Pi OS | NetworkManager · ifupdown | systemd | apt |
| Ubuntu 22.04, 24.04 Server | netplan → systemd-networkd | systemd | apt |
| Fedora ล่าสุด · Rocky/Alma 9 | NetworkManager | systemd | dnf |
| Arch Linux | systemd-networkd · NM | systemd | pacman |
| Alpine (beta) | ifupdown-ng | OpenRC | apk |

---

## 5. สถาปัตยกรรม

```
 browser ──HTTPS/WS──▶ lanfold-web (user: lanfold, ไม่ใช่ root)
                            │  JSON-RPC/HTTP บน unix socket (/run/lanfold/agent.sock, perm 0660 group lanfold)
                            ▼
                      lanfold-agent (root) ──▶ backends ──▶ NetworkManager / nft / systemd / docker / ...
```

- **lanfold-agent** (root): ทำงาน privileged ทั้งหมด · API แคบ, typed, validate ทุก input · ไม่มี generic "run command" ยกเว้น Terminal (ต้องมี role + audit)
- **lanfold-web** (non-root): axum, auth, session, RBAC, serve frontend (embed ด้วย `rust-embed`), WebSocket สำหรับ realtime, OpenAPI (`utoipa`)
- **lanfold-cli** (`lanfold`, alias `lf`): คุยกับ agent ตรงผ่าน socket · ใช้ตอน web เข้าไม่ได้ (`lf status`, `lf apply --confirm`, `lf rollback`, `lf backends`, `lf reset-password`)

### Repo layout
```
lanfold/
├─ Cargo.toml                 # workspace
├─ crates/
│  ├─ lanfold/                # bin หลัก (publish ขึ้น crates.io)
│  ├─ lanfold-core/           # model, desired state, diff/plan, validation, apply/rollback engine
│  ├─ lanfold-platform/       # detection + backend traits + capabilities
│  ├─ lanfold-backend-nm/     # NetworkManager
│  ├─ lanfold-backend-networkd/
│  ├─ lanfold-backend-netplan/
│  ├─ lanfold-backend-ifupdown/
│  ├─ lanfold-backend-nft/    # + iptables fallback
│  ├─ lanfold-backend-dnsmasq/
│  ├─ lanfold-backend-hostapd/
│  ├─ lanfold-backend-systemd/ # + openrc
│  ├─ lanfold-backend-pkg/    # apt/dnf/pacman/apk
│  ├─ lanfold-plugin-host/    # โหลด/ตรวจลายเซ็น/จัดการ lifecycle + permission broker (ไม่มี plugin ในนี้)
│  ├─ lanfold-plugin-sdk/     # SDK สำหรับเขียน plugin (publish ขึ้น crates.io)
│  ├─ lanfold-agent/
│  ├─ lanfold-web/
│  ├─ lanfold-cli/
│  └─ lanfold-proto/          # types ที่ agent/web/cli ใช้ร่วมกัน (serde, schemars)
├─ web/                       # React + Vite + TypeScript + shadcn/ui + TanStack Query/Router
├─ i18n/                      # th.json, en.json (ใช้ร่วม backend + frontend)
├─ api/openapi.yaml           # generate จาก code, commit ไว้ให้ review diff ได้
├─ design/                    # export จาก design artifact (spec)
├─ packaging/                 # deb, rpm, apk, AUR PKGBUILD, systemd + openrc units, install.sh, Dockerfile
├─ tests/                     # integration tests (netns), distro matrix
├─ fixtures/                  # สถานะเครื่องจำลองสำหรับ fake mode (dev บน Mac/Windows)
├─ xtask/                     # cargo xtask: dev, doctor, vm, test-integration, deploy
├─ docs/
└─ .github/workflows/
```
- crates.io ไม่รับ crate ที่ depend กับ crate ที่ไม่ได้ publish → crate ที่ `lanfold` ใช้ต้อง publish ด้วย (ตัดสินใจ 2026-12-14): ตอนนี้ publish ได้คือ `lanfold`, `lanfold-cli`, `lanfold-platform` · `lanfold-plugin-sdk` publish เมื่อ protocol นิ่ง (plugin repo ต้องใช้) · ตัวอื่น `publish = false` จนกว่า `lanfold` จะ depend ถึง
- เวลา publish ต้อง publish ทุก crate ที่เกี่ยวพร้อมกันด้วยเวอร์ชันเดียวกัน (`cargo publish -p lanfold-platform -p lanfold-cli -p lanfold`) · CI รัน `--dry-run` ทุก PR
- Release = push tag `vX.Y.Z` (ตรงกับ `workspace.package.version`) → `.github/workflows/release.yml` → environment `crates-io` (ต้องมีคนอนุมัติ, รับเฉพาะ tag `v*`) → **crates.io trusted publishing (OIDC)** ไม่มี token เก็บไว้ที่ไหน · tag `v*` สร้าง/แก้/ลบได้เฉพาะ admin (ruleset `release-tags`) · ห้ามใส่ build cache ใน release job · crate ใหม่ที่เพิ่มเข้าชุด publish: ครั้งแรกต้อง publish มือด้วย token แล้วตั้ง trusted publisher ใน crates.io (crates.io ยังไม่มี pending publisher)
- backend แต่ละตัวเปิด/ปิดด้วย cargo feature ได้ (default = ทั้งหมด)

### Stack
- Rust stable ล่าสุด, edition 2021 (หรือ 2024 ถ้า toolchain รองรับทุก target)
- `tokio`, `axum`, `tower`, `zbus`, `rtnetlink`/`netlink-packet-*`, `nftables` (หรือ `nft -j` ผ่าน `tokio::process`), `bollard`, `serde`, `schemars`, `utoipa`, `rusqlite` (metrics/audit/sessions), `argon2`, `tracing`, `thiserror`/`anyhow`, `clap`, `rust-embed`
- ห้ามใช้ `sh -c` กับ string ที่ประกอบจาก input · เรียก process ด้วย args array เท่านั้น

---

## 6. Data & config

- `/etc/lanfold/lanfold.toml` — ตั้งค่าของ Lanfold เอง (port, bind, backend override, ภาษาเริ่มต้น)
- `/etc/lanfold/state/*.toml` — desired state แยกตามหมวด (network, firewall, dhcp, wifi, ...) · versioned
- `/var/lib/lanfold/lanfold.db` — SQLite: users, sessions, audit log, metrics rollup, device inventory
  - ตอนนี้ (M2) ยังไม่มี SQLite: ผู้ใช้อยู่ใน `/var/lib/lanfold/users.toml` (perm 0600, argon2id), session และ metrics 1 ชั่วโมงอยู่ในหน่วยความจำ · ย้ายเข้า SQLite ภายหลัง (audit log เป็นไฟล์ JSON lines `/var/lib/lanfold/audit.log` ไปก่อน) เพราะ `rusqlite` (bundled) ต้องใช้ C compiler ซึ่งขัดกับการ cross-compile ด้วย `rust-lld`
- `/var/lib/lanfold/snapshots/` — snapshot ก่อน apply ทุกครั้ง (ใช้ rollback + Backup)
- `/run/lanfold/` — socket, lock, apply handle
- ทุก path ต้อง configurable (บาง distro ใช้ path ต่างกัน, Alpine ไม่มี `/run` แบบเดียวกันในบางกรณี)

## 7. Apply / rollback (ต้องทำให้ถูกตั้งแต่แรก)

1. ผู้ใช้แก้ → เก็บเป็น **pending changes** (ยังไม่แตะระบบ)
2. "บันทึก & Apply" → `plan()` แสดง diff ให้ดูก่อน (human readable)
3. snapshot actual state + desired state เดิม
4. `apply()` ทีละ backend ตามลำดับ dependency (network → dhcp/dns → firewall → wifi → services)
5. เริ่ม timer 90 วิ (ตั้งค่าได้) · browser ต้อง reconnect แล้วกด "ยืนยัน"
6. ไม่ยืนยันภายในเวลา / agent ตรวจพบ health check ล้ม (gateway, DNS, panel reachable) → **rollback อัตโนมัติ**
7. Timer อยู่ใน **agent** (ไม่ใช่ browser) — browser หลุดก็ยัง rollback ได้
8. เขียน audit log ทุกขั้น

## 8. Security
- Auth: argon2id, session cookie (HttpOnly, SameSite=Strict, Secure เมื่อ HTTPS), CSRF token, rate limit + lockout
- RBAC: `admin`, `operator`, `viewer` (+ per-page permission ตาม design หน้า Users & roles)
- Bind ค่าเริ่มต้น: LAN + interface ของ VPN ที่มีอยู่จริง (เช่น `tailscale0`) เท่านั้น · **ไม่ฟังบน WAN** · allowlist CIDR ได้
- HTTPS: self-signed อัตโนมัติ · รองรับ cert จากไฟล์ (cert จากแหล่งอื่น เช่น Tailscale มาจาก plugin)
- Terminal: ต้องเป็น admin, เปิดผ่าน PTY ใน agent, บันทึก audit (ไม่บันทึกสิ่งที่พิมพ์ถ้าเป็น password prompt)
- Secrets (WiFi PSK, WireGuard keys, tokens) เก็บใน state แยกไฟล์ perm 0600, ไม่ส่งกลับ API แบบเต็ม (mask)
- ห้าม log secret

## 9. Plugins (แยกจาก core · ผู้ใช้ติดตั้งเอง)

**หลัก: Lanfold core ไม่มี plugin ติดมาเลย** — ทุก plugin (รวมตัว official) เป็น package แยก มีเวอร์ชัน, release และอัปเดตของตัวเอง ผู้ใช้เลือกติดตั้งจากหน้า ระบบ → Plugins, Setup wizard (ติ๊กเลือก ไม่ติดตั้งให้เงียบๆ) หรือ CLI

### อะไรอยู่ใน core อะไรเป็น plugin
| Core (มากับ Lanfold) | Plugin (ติดตั้งเอง) |
|---|---|
| Status, Interfaces, Multi-WAN, Devices, Wireless, Guest & VLAN, DHCP & DNS, IPv6, Firewall, SQM, Diagnostics | Captive portal auto-login · Cloudflare Tunnel · DNS filtering · WireGuard VPN · DDNS & UPnP · Notifications |
| (ไม่มี) | **Tailscale** (หน้า Tailscale, LocalAPI, subnet router, exit node, sign-in ด้วย Tailscale identity, cert · repo `lanfold/plugin-tailscale`) · **Containers** (Docker/Podman: list, start/stop, logs, prune · repo `lanfold/plugin-containers`) · Scheduled speedtest · Uptime monitor · Wake-on-LAN · Samba/NFS share · Home Assistant bridge · Remote syslog/Loki · ของ community |
| System, Backends, Admin, Users, Language, Startup, Terminal, Software, Audit, Backup, Fleet, Plugin manager | |

> **Containers เป็น plugin** (ตัดสินใจ 2026-12-14): core ไม่มี `ContainerRuntime` backend, crate `lanfold-backend-containers` และหน้า Containers · design ของหน้านั้นยังอยู่ที่ `design/canvas/Containers.dc.html` ให้ plugin ใช้อ้างอิง · core ยังตรวจพบ Docker/Podman ใน `detect` และ firewall ต้องอยู่ร่วมกับตาราง nft/iptables ของ Docker ให้ได้ (ห้ามแตะ) แต่ไม่ได้ควบคุม container เอง
> **Tailscale เป็น plugin** (ตัดสินใจ 2026-12-15) เช่นเดียวกับ Containers: core ไม่คุยกับ `tailscaled` และไม่มีหน้า Tailscale หรือ sign-in ด้วย Tailscale (`LoginVia` เป็นจุดต่อให้ plugin เพิ่ม identity provider) · core ยังตรวจพบ `tailscale` ใน `detect` และ firewall ต้องอยู่ร่วมกับตาราง nft ของ Tailscale ได้ (ห้ามแตะ) · core ต้องไม่ import plugin ตัวไหนตรงๆ

### รูปแบบ plugin
- **Process แยก (out-of-process)** ไม่ใช่ dynamic library: แต่ละ plugin เป็น executable `lanfold-plugin-<id>` (static, musl) ที่ agent สั่ง start/stop
- คุยกับ agent ด้วย **JSON-RPC 2.0 บน unix socket** ที่ agent สร้างให้แต่ละ plugin (`/run/lanfold/plugins/<id>.sock`) · โปรโตคอลมีเวอร์ชัน (`plugin_api = "1"`)
- Plugin **ไม่ได้ root**: รันเป็น user แยก `lanfold-plugin-<id>` · ทำอะไร privileged ต้องขอผ่าน agent API ตาม permission ที่ประกาศไว้เท่านั้น
- บน systemd: sandbox ด้วย unit hardening (`DynamicUser`/`User=`, `ProtectSystem=strict`, `ReadWritePaths=/var/lib/lanfold/plugins/<id>`, `CapabilityBoundingSet=` ว่าง, `RestrictAddressFamilies`, `IPAddressAllow/Deny` ตาม manifest) · บน OpenRC: user แยก + supervise-daemon (sandbox น้อยกว่า แจ้งใน UI)
- อนาคต (ไม่ทำตอนนี้): WASM component (wasmtime) สำหรับ plugin เล็กที่ไม่ต้องรัน process เอง

### Package: ไฟล์ `.lfp`
```
<id>-<version>.lfp   (tar.zst + ลายเซ็น minisign แยกไฟล์ .lfp.minisig)
├─ manifest.toml
├─ bin/<target-triple>/lanfold-plugin-<id>     # x86_64/aarch64/armv7 × musl
├─ ui/              # หน้าเว็บของ plugin (ดูด้านล่าง)
├─ i18n/th.json, en.json
├─ migrations/      # แปลง config ระหว่างเวอร์ชัน
└─ README.md, LICENSE
```

`manifest.toml` ตัวอย่าง:
```toml
id = "speedtest"
name = "Scheduled speedtest"
version = "1.0.3"
plugin_api = "1"
lanfold = ">=0.4, <0.6"           # เวอร์ชัน core ที่รองรับ
publisher = "lanfold"              # ต้องตรงกับ key ที่เซ็น
license = "MIT OR Apache-2.0"

[requires]
plugins = []                       # เช่น ["notify"] (optional = true ได้)
system_packages = []               # เช่น samba → แจ้งผู้ใช้/ติดตั้งผ่าน PackageManager backend
backends = []                      # เช่น ["firewall:nftables"]

[permissions]                      # แสดงให้ผู้ใช้อนุมัติตอนติดตั้ง และตอนอัปเดตถ้าเพิ่มขึ้น
net_egress = ["speedtest.net", "*.ookla.com"]
read = ["wan.status", "interfaces"]
write = []                         # เช่น ["firewall.rules:own-chain", "dhcp.options"]
notify = true
storage = "own"                    # /var/lib/lanfold/plugins/<id>

[ui]
menu = { group = "plugins", label_key = "speedtest.menu", icon = "gauge" }
```

### UI ของ plugin
- **Declarative ก่อน**: plugin ส่ง schema (forms, tables, stats, charts, actions) เป็น JSON → frontend ของ core render ด้วย component ชุดเดียวกับ design system · ไม่มี JS ของ plugin รันในหน้า core → ปลอดภัย และหน้าตาเหมือนกันทุกตัว
- ถ้าจำเป็นต้องมี UI พิเศษ: ESM module ที่ใช้ `@lanfold/plugin-ui` SDK · โหลดได้เฉพาะ plugin ที่ **verified** และรันใน sandbox (iframe แยก origin + postMessage API) ห้ามเข้าถึง session ของ core ตรงๆ
- หน้าของ plugin โผล่ใน sidebar กลุ่ม Plugins **เฉพาะตอนติดตั้งและเปิดอยู่** · ปิดแล้วเมนูหาย config ยังอยู่

### Catalog, ลายเซ็น และความปลอดภัย
- Official catalog: `https://plugins.<domain>/index.json` (signed) · โดเมนยังไม่ fix (ดู `../CLAUDE.md`) · URL ต้องตั้งค่าได้ใน `lanfold.toml` ห้าม hardcode · เพิ่มแหล่ง community ได้ (git repo หรือ URL ของ index)
- ทุก `.lfp` ต้องมีลายเซ็น **minisign** · key ของ official ฝังมากับ core · แหล่ง community ผู้ใช้ต้องกด trust key เองครั้งแรก และ UI ติดป้าย "community / ไม่ได้ verify"
- ติดตั้งจากไฟล์ `.lfp` ตรงได้ (offline) แต่ถ้าไม่มีลายเซ็นที่ trust → admin ต้องยืนยันซ้ำ + บันทึก audit
- ตอนติดตั้ง: แสดงหน้า review (เวอร์ชัน, publisher, ขนาด, arch, ลายเซ็น, **permission ทั้งหมด**) → ผู้ใช้กดยืนยัน (ตาม design หน้า Plugins)
- อัปเดตที่ขอ permission เพิ่ม → ต้องขออนุมัติใหม่ ไม่อัปเดตอัตโนมัติ
- ถอนการติดตั้ง: ถามว่าเก็บ config/ข้อมูลไว้หรือลบทิ้ง · rollback สิ่งที่ plugin เคยแก้ใน network/firewall ผ่าน apply engine ปกติ
- Plugin ที่แก้ network/firewall ทำผ่าน desired state ของ core (เช่น chain ของตัวเองใน `inet lanfold`) จึงอยู่ใน apply-with-rollback และ Backup เหมือนกัน

### CLI
```
lf plugin search <คำ>
lf plugin install <id>[@version] | ./file.lfp
lf plugin list | info <id> | enable <id> | disable <id>
lf plugin update [--all] | remove <id> [--purge]
lf plugin source add <url> | list | remove <url> | trust <key>
```

### Repo
- Core ไม่มีโค้ด plugin · **1 plugin = 1 repo**: `lanfold/plugin-<id>` (ชื่อตรงกับ binary `lanfold-plugin-<id>`) เช่น `lanfold/plugin-notify`, `lanfold/plugin-captive-portal`, `lanfold/plugin-cloudflare-tunnel` · แต่ละ repo มีเวอร์ชัน, release, issue และ maintainer ของตัวเอง
- Repo กลางของระบบ plugin:
  | Repo | หน้าที่ |
  |---|---|
  | `lanfold/plugin-template` | GitHub template repo สำหรับเริ่ม plugin ใหม่ (official และ community): manifest, layout `.lfp`, CI, test harness |
  | `lanfold/plugin-workflows` | reusable GitHub Actions workflow: build ทุก arch (x86_64/aarch64/armv7 × musl) → แพ็ก `.lfp` → แนบ build provenance (artifact attestation) · ทุก plugin repo เรียกใช้ ไม่ก๊อป CI |
  | `lanfold/catalog` | `index.json` ที่เซ็นแล้ว (serve ที่ `plugins.<domain>`) · **ที่เดียวที่เซ็น** |
- **การเซ็น**: plugin repo **ไม่มี** minisign key · release ของ plugin repo → `lanfold/catalog` ตรวจ provenance ว่ามาจาก workflow ของ `lanfold/plugin-workflows` บน repo ใน org จริง → เซ็น `.lfp` + อัปเดต index · private key อยู่ใน environment secret ของ `lanfold/catalog` เท่านั้น (required reviewers)
- Plugin repo ใช้ `lanfold-plugin-sdk` จาก crates.io (pin เวอร์ชัน) · อัปเดต SDK ทุก repo ด้วย Renovate/Dependabot · CI ของแต่ละ plugin ทดสอบกับ core 2 เวอร์ชัน (release ล่าสุด + `main`) ให้ตรงกับช่วง `lanfold = "..."` ใน manifest
- `crates/lanfold-plugin-host` (ใน core): โหลด manifest, ตรวจลายเซ็น, จัดการ lifecycle, permission broker
- `crates/lanfold-plugin-sdk` (publish ขึ้น crates.io ให้คนอื่นเขียน plugin ได้): types ของ protocol, helper สร้าง UI schema, test harness ที่จำลอง agent
- `xtask plugin dev <path>`: รัน plugin จาก source ต่อกับ agent จริงหรือ fake mode (Mac/Windows ใช้ได้)
- Plugin ไม่ต้องเขียนด้วย Rust ก็ได้ (protocol เป็น JSON-RPC) แต่ official ใช้ Rust

## 10. API
- REST + JSON ใต้ `/api/v1` · realtime เป็น **SSE** ที่ `/api/v1/stream/metrics` (ข้อมูลทางเดียว frontend ใช้ `EventSource` อยู่แล้ว · ตัดสินใจ 2026-12-14 แทน WebSocket) · ถ้าต้องการสื่อสารสองทาง (เช่น Terminal) ค่อยเพิ่ม `/api/v1/ws`
- Types ใน `lanfold-proto` → generate OpenAPI → generate TS client ให้ `web/` (`openapi-typescript`)
- Error format เดียวกันทั้งระบบ: `{ code, message_key, params, detail? }` (message แปลที่ frontend ผ่าน i18n key)
- ทุก endpoint ที่เปลี่ยนระบบคืน `pending_change_id` ไม่ใช่ apply ทันที

## 11. i18n
- Key-based (`network.interfaces.title`) ใน `i18n/{th,en}.json` ใช้ร่วม backend (notification, CLI) + frontend
- CI ตรวจว่า key ครบทุกภาษา
- วันที่: ไทยใช้ พ.ศ. (`Intl.DateTimeFormat('th-TH-u-ca-buddhist')`)

## 12. Build & packaging
- Targets: `x86_64`, `aarch64`, `armv7` × `gnu` + `musl` · cross-compile ด้วย `cargo zigbuild` หรือ `cross`
- Frontend build แล้ว embed เข้า `lanfold-web` (binary เดียวมีทุกอย่าง)
- Packages: `.deb` (cargo-deb), `.rpm` (cargo-generate-rpm), Alpine `APKBUILD`, AUR `PKGBUILD`, tarball + `install.sh` (ตรวจ distro แล้วติดตั้ง unit ที่ถูกต้อง), Docker image (สำหรับ demo/dev เท่านั้น)
- Service units: systemd (`lanfold-agent.service`, `lanfold-web.service`, socket activation ได้) + OpenRC init scripts
- สร้าง system user/group `lanfold` ตอนติดตั้ง

## 12.5 Platform support & dev environment

### ใครรันที่ไหน
| ส่วน | Linux | macOS | Windows |
|---|---|---|---|
| `lanfold-agent` + backends (คุมระบบจริง) | ✅ production | ❌ compile ข้าม | ❌ compile ข้าม |
| `lanfold-web` (รันกับ fake หรือ remote agent) | ✅ | ✅ dev | ✅ dev |
| `lanfold-cli` (remote mode) | ✅ | ✅ | ✅ |
| `lanfold-core`, `lanfold-proto`, `lanfold-platform` (traits + fake) | ✅ | ✅ | ✅ |
| `web/` frontend | ✅ | ✅ | ✅ |

กติกาโค้ด:
- crate ที่ต้อง build ได้ทุก OS: `lanfold-core`, `lanfold-proto`, `lanfold-platform` (ส่วน traits/fake), `lanfold-web`, `lanfold-cli`, `lanfold-plugin-sdk`, `lanfold-plugin-host` (ส่วน manifest/ลายเซ็น)
- โค้ดที่แตะ Linux จริง (netlink, D-Bus, nft, `/proc`, `/sys`, PTY, unix socket server ฝั่ง agent) อยู่หลัง `#[cfg(target_os = "linux")]` หรือแยก crate ที่ใส่ไว้ใน `[target.'cfg(target_os = "linux")'.dependencies]`
- workspace ใช้ `default-members` ที่ build ได้ทุก OS · `cargo build` บน Mac/Windows ต้องผ่านโดยไม่ต้องใส่ flag
- ใช้ `std::path` / `camino` เสมอ ห้ามต่อ path ด้วย `/` แบบ string ในโค้ดที่รันฝั่ง dev
- เครื่องมือ dev ทั้งหมดเป็น **`cargo xtask`** (Rust) ไม่ใช้ bash script เพื่อให้รันบน Windows ได้
- `.gitattributes`: `* text=auto eol=lf` (ไฟล์ config ที่ render ลง Linux ต้องเป็น LF) · ระวังชื่อไฟล์ที่ต่างกันแค่ตัวพิมพ์เล็ก/ใหญ่ (macOS/Windows ไม่แยก)

### โหมดการ dev (3 แบบ)

**1. Fake mode — ทำ UI / API / logic (Mac, Windows, Linux ได้หมด)**
```
cargo xtask dev            # รัน lanfold-web --fake + vite dev server (proxy /api → web)
cargo xtask dev --fixture ubuntu-24.04-netplan
```
- `FakeBackend` ทุกหมวดอ่านสถานะจาก **fixtures** ใน `fixtures/<name>/` (OS, interfaces, routes, leases, services, packages, logs, metrics) และจำลองการ apply/rollback ในหน่วยความจำ รวมถึงจำลอง apply ที่ล้มเพื่อทดสอบ rollback
- fixtures ที่ต้องมี: `debian-13-nm-rpi4`, `ubuntu-24.04-netplan`, `fedora-nm`, `arch-networkd`, `alpine-openrc`, `minimal-no-wifi`, `broken-dns` (กรณีผิดพลาด)
- สร้าง fixture จากเครื่องจริงได้: `lf dump-fixture > fixture.tar` (ตัดข้อมูลลับ, MAC/IP สุ่มใหม่)
- realtime (กราฟ, log follow) สร้างข้อมูลจำลองต่อเนื่อง

**2. Linux VM — ทดสอบ backend จริง**
- macOS: OrbStack (แนะนำ) · Lima · UTM
- Windows: WSL2 (เปิด `systemd=true` ใน `/etc/wsl.conf`) · หรือ Hyper-V / VirtualBox ถ้าต้องใช้ NetworkManager เต็มรูป
- `cargo xtask vm up <distro>` สร้าง VM/container ของ distro นั้นพร้อม NM/networkd + netns สำหรับ test
- integration tests (netns) รันใน VM/WSL2 เท่านั้น: `cargo xtask test-integration` จะตรวจว่าอยู่บน Linux ถ้าไม่ใช่ให้บอกวิธีเปิด VM แทนการ fail แบบงงๆ
- Wi-Fi AP / client ทดสอบใน VM ไม่ได้ → ใช้ `mac80211_hwsim` (Linux VM ที่ kernel มี module) หรือเครื่องจริง

**3. Remote agent — dev web บนเครื่องตัวเอง คุมเครื่องจริง (เช่น Pi)**
```
cargo xtask dev --agent ssh://krisana@gw-pi      # forward unix socket ผ่าน SSH
```
- web บน Mac/Windows ต่อ agent บนเครื่อง Linux จริงผ่าน SSH socket forwarding (`ssh -L /tmp/lanfold.sock:/run/lanfold/agent.sock`) หรือ TCP + mTLS
- โหมดนี้แสดงแถบเตือนสีแดงใน UI ตลอด ("ต่อเครื่องจริง: gw-pi")

### Cross-compile จาก Mac / Windows ไปเครื่อง Linux
- macOS: `cargo zigbuild --target aarch64-unknown-linux-musl` ได้ตรงๆ (ติดตั้ง zig)
- Windows: ทำใน WSL2 (แนะนำ) หรือ `cross` ผ่าน Docker Desktop
- `cargo xtask deploy ssh://host` = build สำหรับ arch ของเครื่องปลายทาง → scp → restart service (ถามก่อนทุกครั้ง)

### Toolchain ที่ต้องมี (เขียนไว้ใน `docs/dev-setup.md` แยกตาม OS)
- Rust stable (`rust-toolchain.toml` ปักเวอร์ชัน + targets) · Node LTS + pnpm · zig (สำหรับ cross-compile)
- macOS: Xcode Command Line Tools, OrbStack
- Windows: Visual Studio Build Tools (MSVC), WSL2 + Ubuntu
- `cargo xtask doctor` ตรวจว่าเครื่อง dev มีครบหรือยัง แล้วบอกคำสั่งติดตั้งตาม OS

## 13. Testing
- Unit tests: diff/plan, validation, renderers (golden files สำหรับ config ที่ render ออกมา เช่น `.network`, netplan YAML, nft ruleset, dnsmasq conf)
- Integration: ใช้ **network namespaces** (`ip netns`) + veth จำลอง WAN/LAN ไม่แตะ network จริงของเครื่อง CI
- Distro matrix: รันใน container ของแต่ละ distro (systemd-in-container หรือ VM สำหรับ test ที่ต้องมี NM/networkd จริง)
- Backend mock: ทุก trait มี `FakeBackend` สำหรับ test core + web
- Frontend: Vitest + Playwright (เทียบกับ design)
- **ห้ามรัน test ที่แก้ network ของเครื่อง dev** นอก netns
- CI รันบน `ubuntu-latest` อย่างเดียว: ทุก crate + frontend tests + integration (netns) + distro containers (ตัดสินใจ 2026-12-14: เอา macOS/Windows ออกจาก CI)
  - macOS/Windows ยังเป็นเครื่อง dev ที่รองรับ (fake mode, `cargo build` ด้วย `default-members`) แต่ CI **ไม่ตรวจ** ให้ — ปัญหาเฉพาะ OS เหล่านั้นต้องเจอด้วยมือบนเครื่อง dev

## 14. Conventions
- `cargo fmt`, `cargo clippy -- -D warnings`, `cargo deny` (license/advisory) ใน CI
- Conventional commits · PR เล็ก · ทุก PR ต้องผ่าน CI matrix
- License: `MIT OR Apache-2.0`
- เอกสาร: `docs/backends.md` อธิบายว่าเพิ่ม backend ใหม่ยังไง (สำคัญ เพราะโปรเจกต์อยู่ได้ด้วย backend)

---

## 15. Roadmap

**M0 — Scaffold**
- workspace ตาม layout · build ได้บน Linux/macOS/Windows · fake mode + fixtures ชุดแรก · CI (fmt, clippy, test, build ทุก target บน Linux) · `cargo publish` crate `lanfold` 0.0.1 (มีเนื้อหาจริง: `lanfold --version`, `lanfold detect`)

**M1 — Platform detection (read-only)**
- `lanfold-platform` ตรวจทุกอย่างในข้อ 4.1 · `lf detect` พิมพ์ผล (table + `--json`) · test ใน distro matrix

**M2 — Agent + web skeleton (read-only)** · ทำแล้ว (2026-12-14): agent socket, auth (argon2id, session, CSRF, lockout), Login/Overview/Backends/Interfaces/System log/Processes/Realtime graphs ใช้งานจริงบน Raspberry Pi 3 · ยังไม่ทำ: HTTPS, bind ตาม LAN/Tailscale อัตโนมัติ, SQLite, RBAC ต่อหน้า, metrics เกิน 1 ชั่วโมง — ดู `docs/running.md`
- agent socket + auth + หน้า Login, Overview, Backends, Interfaces (อ่านอย่างเดียว), System log, Processes · realtime graph

**M3 — Network write path** · ทำแล้ว (2026-12-15): apply/rollback engine เต็มรูป (`lanfold-core`: pending, plan, snapshot, apply ตามลำดับ dependency, หน้าต่างยืนยันที่ตัวจับเวลาอยู่ใน agent, rollback อัตโนมัติเมื่อ health ล้ม/หมดเวลา, กู้คืนหลัง crash, **โหลดค่าที่ confirm แล้วกลับมาเองหลังรีบูต** (ไม่มีหน้าต่างยืนยัน, ล้มแล้วย้อนกลับและเตือนดัง ๆ), audit log ที่ถ้าเขียนไม่ได้ agent จะไม่เริ่ม, `--socket-group`, unit systemd เบื้องต้นใน `packaging/systemd/`) + firewall nftables บน `inet lanfold` (โมเดลเชิงโครงสร้างใน `lanfold-proto/src/firewall.rs`) + API `/api/v1/firewall/*` (เขียนได้เฉพาะ admin) ทดสอบกับ nft จริงใน netns · หน้า Firewall ใน frontend สร้างใหม่ตาม schema จริง (zones, rules, port forwards, NAT, custom) พร้อมแถบนับถอยหลังยืนยัน/ย้อนกลับ และแผนก่อน apply · **ทำแล้วเพิ่ม (2026-12-15)**: backend systemd-networkd (`lanfold-backend-networkd`, เปิดด้วย `--network-dir`, เขียนเฉพาะไฟล์ `05-lanfold-<if>.network` ที่มี marker) + หน้า Interfaces แก้ที่อยู่ได้ (DHCP/static, gateway, DNS, MTU, DHCP server ในตัวของ networkd) ผ่าน apply engine ตัวเดียวกับ firewall, สิทธิ์ `network_write` · **ทำแล้วเพิ่ม (2026-12-16)**: backend NetworkManager (`lanfold-backend-nm`, D-Bus ผ่าน `zbus`): profile `Lanfold <if>` ที่มี marker + config ที่ใช้สร้างเก็บใน `connection.stable-id` (ไม่ใช้ `user.data` เพราะ NM ของ Ubuntu เก็บผ่าน netplan แล้วทำค่านี้หาย), autoconnect-priority 100, profile ของผู้ใช้ไม่แตะ · agent เลือก backend ด้วย `--network-backend off|networkd|networkmanager|auto` (ค่าเริ่มต้น off) · `Applier::backend()`/`features()` ส่งไปถึง UI (`backend`, `features` ใน view) ให้ซ่อน DHCP server เมื่อ backend ทำไม่ได้ · `describe` และ health check default route ย้ายไปใช้ร่วมกัน (`lanfold_proto::network::describe`, `lanfold_core::route`) · NM รองรับเฉพาะ interface แบบมีสาย (ethernet/veth) และไม่มี DHCP server · ทดสอบกับ NM จริงใน namespace ด้วย `tests/e2e/networkmanager.sh` · **ทำแล้วเพิ่ม (2026-12-16)**: health check ของ network เช็ก default route + gateway (ping) + DNS resolver (query ไปที่ root) เฉพาะสิ่งที่เคยทำงานก่อน apply (`lanfold_core::health`) · ไม่เช็ก panel เพราะถ้าเข้าไม่ได้ก็กดยืนยันไม่ได้ และหน้าต่างยืนยัน rollback ให้เอง · firewall ใช้ health เดียวกัน (ต้องยังถึง gateway/DNS ได้เท่าที่เคยถึงก่อน apply) · **ทำแล้วเพิ่ม (2026-12-16)**: backend DHCP & DNS (`lanfold-backend-dnsmasq`, หมวด `dhcp`, เปิดด้วย `--dhcp-backend dnsmasq`): รัน dnsmasq ของ Lanfold เองผ่าน unit `lanfold-dnsmasq.service` ที่เริ่มเมื่อมีไฟล์ config เท่านั้น, ผูกเฉพาะ interface ของ scope ไม่ชน systemd-resolved, ตรวจด้วย `dnsmasq --test` ก่อนใช้, API `/api/v1/dhcp/*` (สิทธิ์ `network_write`), ทดสอบกับ dnsmasq + DHCP client จริงใน namespace (`tests/e2e/dnsmasq.sh`) · หน้า DHCP & DNS (`/lan`) ต่อกับ `/api/v1/dhcp/*` จริงแล้ว (ช่วง DHCP, static lease, DNS record + ตั้งค่า DNS, lease ที่ใช้อยู่แบบอ่านอย่างเดียว) ใช้ flow apply ร่วมกับหน้า Interfaces (`web/src/pages/changes.tsx`) · แท็บ Resolv & Hosts files และ Advanced ครบ · apply เช็กว่า interface มี IPv4 และ pool อยู่ในวงเดียวกันก่อนแตะ unit · health ถาม DNS จริง (`version.bind`) บน interface ที่แจก · เมื่อมี backend DHCP & DNS dialog ของ Interfaces ซ่อนสวิตช์ DHCP server ของ networkd แล้วชี้มาหน้านี้ · ทดสอบ `lanfold-dnsmasq.service` กับ systemd และ `systemctl` จริงแล้ว (`sudo bash tests/e2e/systemd.sh`, ใช้ dummy link, ลบทุกอย่างตอนจบ, ไม่รันใน CI) · **ทำแล้วเพิ่ม (2026-12-16)**: Wireless / hostapd (`lanfold-backend-hostapd`, หมวด `wifi`, เปิดด้วย `--wifi-backend hostapd`): unit template `lanfold-hostapd@.service` หนึ่ง instance ต่อ interface, config 0600, รหัสผ่านเป็น write-only (API ส่งกลับแค่ `passphrase_set`, บันทึกโดยไม่ใส่รหัสผ่านคือใช้ของเดิม), `/api/v1/wifi/*` (สิทธิ์ `network_write`) + `/wifi/radios` อ่านจาก `iw`, หน้า Wireless ต่อของจริง · ยังไม่ได้ทดสอบกับ hostapd จริง: ต้อง `apt install hostapd` แล้วรัน `sudo bash tests/e2e/hostapd.sh` (ใช้ mac80211_hwsim) · ยังไม่ได้สั่งให้ NetworkManager ปล่อย interface Wi-Fi เอง · **ทำแล้วเพิ่ม (2026-12-16)**: Multi-WAN (`lanfold-backend-wan`, หมวด `wan`, เปิดด้วย `--wan-backend routes`): failover (metric ตาม priority) หรือ load balance (multipath route ตามน้ำหนัก) ด้วย default route ที่ติด `proto 99` เท่านั้น (route ของ DHCP/NM/ผู้ใช้ไม่แตะ), monitor ใน agent ping ผ่านแต่ละ WAN (`ping -I`) แล้วเขียน route ใหม่เมื่อผลเปลี่ยนครบ fail/recover count, `/api/v1/wan/*` (สิทธิ์ `network_write`) + `/wan/status`, หน้า Multi-WAN ต่อของจริง, ทดสอบ `ip` และ monitor จริงใน netns ด้วย `bash tests/e2e/wan.sh` (ไม่ต้อง root) · **ทำแล้วเพิ่ม (2026-12-16)**: Wi-Fi client (`--wifi-client networkmanager`): สแกนและต่อเครือข่ายจากหน้า Wireless ผ่าน D-Bus ของ NetworkManager (`lanfold-backend-nm/src/wifi.rs`, `/api/v1/wifi/networks|join`), ต่อไม่สำเร็จแล้วกลับเครือข่ายเดิม · สแกนทดสอบกับ NM จริงแล้ว ยังไม่เคยทดสอบการ join จริง · ยังไม่มี: failback แบบหน่วงเวลา, flush conntrack, routing rules ต่อเครื่อง/subnet, ประวัติ failover, WAN ที่ไม่ใช่ interface มี gateway ตายตัว (DHCP/PPPoE) · ทดสอบ agent ที่รันเป็น root ผ่าน web API บนเครื่องจริงแล้ว (`sudo bash tests/e2e/wan-host.sh`, failover เท่านั้น, ย้อน route กลับครบ)
- NetworkBackend: NetworkManager + systemd-networkd ก่อน (ครอบคลุม Debian/Ubuntu/Fedora/Arch) · apply/rollback engine เต็มรูป · Interfaces, DHCP & DNS, Firewall (nftables)

**M4 — ขยาย**
- netplan, ifupdown, iptables fallback, hostapd, Multi-WAN, Devices, Wireless, Guest/VLAN, IPv6, SQM, Software, Startup & Tasks, Backup

**M5 — Plugin system + Fleet**
- **เริ่มแล้ว (2026-12-16)**: `lanfold-plugin-sdk` (manifest.toml + validate, JSON-RPC 2.0 บน unix socket, server/client) และ `lanfold-plugin-host` (สแกน/โหลด manifest, start process ด้วย `--socket --data-dir`, เรียก/หยุด) ทดสอบกับ process จริง · agent เริ่ม plugin ผ่าน `--plugins-dir` + `/api/v1/plugins`, หน้า Plugins และหน้าของ plugin วาดจาก UI schema (`lanfold-plugin-sdk::ui`, `plugin.ui`/`plugin.i18n`) · sandbox แบบ systemd (`--plugins-sandbox systemd`, `lanfold-plugin@.service`, ไม่มีเครือข่ายเมื่อ `net_egress` ว่าง; ทดสอบจริงด้วย `sudo bash tests/e2e/plugin-sandbox.sh` — ยังไม่เคยรัน) · ยังไม่มี: `.lfp`/ลายเซ็น, permission broker, restart plugin ที่ crash, กรอง `net_egress` ต่อ host, sandbox บน OpenRC · plugin แรก `../plugin-captive-portal` (ยังไม่ได้ push)
- plugin host, `.lfp` format, ลายเซ็น minisign, catalog, permission review, หน้า Plugins, `lf plugin …`, SDK
- `lanfold/plugin-template`, `lanfold/plugin-workflows`, `lanfold/catalog` ก่อน แล้วสร้าง repo `lanfold/plugin-<id>` ทีละตัว (เริ่มจาก `plugin-notify`, `plugin-captive-portal`, `plugin-cloudflare-tunnel`, `plugin-containers`)
- Users & roles, Audit, Fleet (หลายเครื่องผ่าน Tailscale/mTLS)

**M6 — Packaging & docs**
- deb/rpm/apk/AUR/install.sh, docs, setup wizard ครบ, OpenRC

---

## 16. งานแรกที่ต้องทำตอนนี้

1. สร้าง workspace ตามข้อ 5 (crate ว่างที่ compile ได้ + `publish = false` ทุกตัวยกเว้นที่ระบุในข้อ 5) · ตั้ง `default-members`, `cfg(target_os = "linux")`, `.gitattributes`, `rust-toolchain.toml` และ `xtask` ตามข้อ 12.5 ให้ `cargo build` ผ่านบน macOS / Windows ตั้งแต่ commit แรก
2. `crates/lanfold/Cargo.toml` ใส่ metadata ครบสำหรับ crates.io:
   `description`, `license = "MIT OR Apache-2.0"`, `repository = "https://github.com/lanfold/lanfold"`, `homepage`, `readme`, `keywords` (≤5), `categories`
3. ทำ `lanfold-platform` ขั้นต้น: อ่าน `/etc/os-release`, ตรวจ init, ตรวจ binary + D-Bus services, board profile → `lanfold detect` พิมพ์ผล
4. README (อังกฤษ) อธิบายโปรเจกต์ + สถานะ early development
5. GitHub Actions: fmt, clippy, test, build matrix (x86_64/aarch64 × gnu/musl) + job รัน `lanfold detect` ใน container debian, ubuntu, fedora, arch, alpine (CI รันบน Linux อย่างเดียว ไม่มี job macOS/Windows)
6. `cargo xtask doctor` และ `docs/dev-setup.md` (macOS / Windows / Linux)
7. `cargo publish --dry-run` ให้ผ่าน แล้ว**หยุดถามผู้ใช้ก่อน** `cargo publish` จริง (publish แล้วลบไม่ได้)

### ข้อควรระวังตอนทำงาน
- GitHub org คือ `lanfold` (rename แล้ว) · repo core: `https://github.com/lanfold/lanfold`
- อย่ารันคำสั่งที่แก้ network, firewall หรือ service ของเครื่อง dev โดยไม่ถาม
- ถ้า spec ในไฟล์นี้ขัดกับ design ให้ถือ design เป็นหลักสำหรับ UI และไฟล์นี้เป็นหลักสำหรับสถาปัตยกรรม แล้วแจ้งผู้ใช้
