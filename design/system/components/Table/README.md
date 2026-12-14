# Table

Tables list records: devices, leases, rules, containers, peers.

- Real `<table>` with `<thead>`; headers in `muted-foreground` 13px; cells 9px × 14px padding; lines on cells, not rows.
- Technical values (IP, MAC, port, interface) in `mono`; names in `body-strong`.
- Row actions are `lf-btn--sm` aligned right; destructive ones as icon buttons with `aria-label`.
- Selected rows get `is-selected`; a bulk-action bar (primary fill) replaces the toolbar while rows are selected.
- Over ~25 rows: search, filter chips, sortable headers (↑ ↓), pagination. Logs and query logs use virtual scroll instead.
- Wide tables scroll inside an `overflow-x: auto` box; never squeeze columns below their content.
