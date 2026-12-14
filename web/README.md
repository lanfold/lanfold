# web

Lanfold's frontend: React 19 + Vite + TypeScript (strict) + shadcn/ui (Radix, neutral) + Tailwind CSS v4 +
TanStack Router/Query. It is built to `dist/` and embedded into `lanfold-web` with `rust-embed`.

```sh
pnpm install
pnpm dev                                   # http://localhost:5173 with the dev-only fake API
LANFOLD_FIXTURE=alpine-openrc pnpm dev     # another fixture
LANFOLD_FAKE_FAIL=overview pnpm dev        # make /api/v1/overview return 503
pnpm typecheck && pnpm lint && pnpm test && pnpm i18n:check && pnpm build
pnpm exec playwright install chromium && pnpm e2e   # desktop 1440px + phone 390px
```

## Design is the spec

- Layout and behaviour follow `../design/canvas/*.dc.html`; colours and sizes come from
  `../design/system/tokens.json`.
- `src/styles/tokens.css` is generated (`pnpm tokens`, checked in CI). It defines every design token for
  light and `.dark`, and exposes each colour to Tailwind (`bg-success`, `text-zone-lan-foreground`, ...).
- `src/index.css` maps the shadcn/ui variables that the design does not name (`--popover`, `--accent`,
  `--destructive`, `--sidebar-*`, ...) onto design tokens, so there is one source of colour.
- shadcn/ui components live in `src/components/ui/` (added with `pnpm dlx shadcn@4.24.1 add <name>`). Local
  changes made to match the design system: control heights 36/30px (Button, Input), Badge 22px with
  `radius-sm` and `zone-*` variants, Alert `warning` and design-coloured `destructive`, phone breakpoint 760px.
  Review these with `shadcn add <name> --diff` before updating a component.
- No raw colours in app code: use semantic classes or tokens. App-specific CSS classes, if ever needed,
  use the `lf-` prefix.

## Layout

| Path | What |
|---|---|
| `src/router.tsx` | App shell (sidebar, topbar, ⌘K palette, phone tab bar, backend-offline state) and routes |
| `src/nav.ts` | Information architecture from `Sidebar.dc.html`; pages not built yet render a placeholder |
| `src/pages/` | Pages, lazy-loaded |
| `src/components/` | App components; `ui/` is shadcn/ui |
| `src/api/` | `/api/v1` client, wire types (mirror `lanfold-platform` serde output until `lanfold-proto` + openapi-typescript), queries |
| `src/i18n/` + `../i18n/{th,en}.json` | Key-based messages shared with the backend; Thai dates use the Buddhist calendar |
| `dev/fake-api.ts` | Dev-only `/api/v1` (Vite `apply: "serve"`, never in `dist/`). `/platform` serves real `lanfold detect --json` output from `dev/fixtures/` (CI checks it is current) |
| `e2e/` | Playwright tests against `vite dev` |

## Supply chain

Dependencies are pinned exactly (`.npmrc` `save-exact`), dependency install scripts stay blocked, and CI
runs `pnpm audit --prod`.
