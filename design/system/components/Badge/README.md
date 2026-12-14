# Badge

Badges label state; the coloured dot carries the meaning and the text says it in words.

- Status uses a dot plus text, never colour alone: `lf-dot--ok` (online, running, passed), `--warn` (standby with an issue, needs approval), `--bad` (failed, exited, down), `--info` (waiting, informational), plain dot = off or unplugged.
- Plain badge without a dot for tags: `static`, `built-in`, sizes.
- Zone badges (`lf-zone--lan|wan|vpn|docker`) only for firewall zones and network names.
- Keep text to 1–3 words; put detail in a muted line next to it.
