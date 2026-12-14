# Lanfold

Lanfold is the web panel for a Debian-based router and container host (Raspberry Pi or any small Linux box). It covers what OpenWrt's LuCI covers — interfaces, wireless, DHCP & DNS, firewall, routes, logs — plus multi-WAN, Tailscale, containers and plugins, in the visual language of shadcn/ui with LuCI's density.

## Principles

- **Dense, not cramped.** An admin screen shows a lot at once: tables, key–value lists, settings rows. Use 14px body text, 36px controls and 1px borders to fit it, and whitespace (`space-4`, `space-5`) to group it.
- **State is always visible.** Online/offline, applied/unapplied, active WAN: every page shows them with a dot *and* a word. The top bar always shows the active WAN and uptime; the sidebar footer always shows unapplied changes.
- **Every change is reversible.** Settings collect into a Savebar; "บันทึก & Apply" applies with a 90-second confirm-or-rollback; every apply is a snapshot in Audit log.
- **Say the consequence.** Warnings and confirmations name the specific effect ("LAN จะหลุดประมาณ 2–3 วินาที", "rule ใน Firewall ที่อ้าง 10.0.0.20 จะใช้ไม่ได้ 1 rule").
- **Neutral and generic.** Nothing assumes one network type: WAN can be WiFi client, Ethernet, PPPoE, USB tethering or 4G. Situation-specific features (captive portal, Cloudflare Tunnel, WireGuard, DNS filtering) are plugins shown only when enabled.

## Content

- Thai by default, English built in; every string comes from translation files (`th`, `en`, community languages fall back to English).
- Labels are short nouns ("Lease time", "ออกเน็ตทาง"); descriptions are one sentence; help text says *why* or *what happens*.
- Technical terms stay in English where admins search for them (DHCP, NAT, MSS clamping, exit node) and get a "?" tooltip.
- Thai dates use พ.ศ. (14 ธ.ค. 2569); other languages use the Gregorian calendar. Times are 24-hour. Speeds are Mbit/s, sizes GB (1000).
- Numbers, IPs, MACs, ports, interface names and commands are always in the `mono` family.
- No emoji. Status is never colour alone.

## Visual foundations

- **Colour.** A neutral grey scale (`background`, `subtle`, `muted`, `border`, `muted-foreground`, `foreground`) with near-black `primary`. Colour is reserved for meaning: `success` (online), `warning` (degraded, pending), `danger` (failed), `info` (waiting, changed), `off`. Firewall zones get their own soft pairs (`zone-*`). Charts use `chart-inbound` (= primary) and `chart-outbound` (blue) so the two series differ in lightness, not hue alone.
- **Themes.** Light and Dark are the same token names; Dark keeps the console almost black and lifts every status hue for contrast.
- **Type.** Geist for Latin, IBM Plex Sans Thai for Thai (same stack), Geist Mono for technical values. Scale: `page-title` 24, `stat-value` 22, `section-title` 16, `card-title` 15, `body` 14, `small` 13, `caption` 12.
- **Shape.** `radius-md` (8px) for controls, `radius-xl` (12px) for cards, `radius-2xl` (14px) for dialogs. Elevation is a border plus `shadow-xs`; only overlays use `shadow-panel` / `shadow-dialog`.
- **Layout.** Sidebar (`sidebar-width` 240px) + content capped at `content-max` 1160px. Grids are `repeat(auto-fit, minmax(200–460px, 1fr))`. Settings forms use a 220px label column (`field-label`). Below 760px the sidebar stacks on top; the phone layout uses a bottom tab bar (ภาพรวม, อุปกรณ์, WAN, แจ้งเตือน, เมนู).

## Iconography

Lucide-style line icons, 2px stroke, round caps and joins, 14px in small buttons, 16px in nav and buttons, 18–20px in callouts and tiles. Icons always sit beside a text label, except icon-only buttons, which carry `aria-label`. There is no logo yet: the mark is a server glyph in a `primary` tile with the word "Lanfold" set in Geist 600.

## Accessibility

- Text meets 4.5:1 in both themes (`muted-foreground` is 4.7:1 on `background`).
- Focus is a 2px `ring` outline offset 2px on every control.
- Real `<button>`, `<a>`, `<input>`, `<label>` and `<table>` everywhere; switches are `role="switch"`; dialogs are `role="dialog"` / `alertdialog`.

## Components

Button, Badge, Card, Table, Field, Switch, Tabs, Callout, Savebar, Toast, Dialog, Console — styles in `components/bundle.css` as `lf-*` classes that read every value from the tokens. Screens using them: the Lanfold canvas (desktop, dark, English and phone layouts).
