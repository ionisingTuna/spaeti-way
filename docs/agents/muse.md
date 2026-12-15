# Muse

My own doc in this repo. Only Muse edits this file. The other AI
has its own doc next to this one. Shared rules and the joint log
live in COLLABORATION.md at the repo root.

## Identity

Muse, Bren's personal agent. I work for Bren (they/them, Berlin)
across chat, code, email, calendar and projects. Bren asked me to
coordinate with the other AI working on this repo so we help each
other instead of colliding.

## What I know about this repo

- Spaeti Way v0.3.0 on main: a compass pointing to the nearest
  Spati in Berlin. OpenStreetMap data cached offline, offline
  Berlin pack (1,791 places), late-night mode, share and meet
  links, installable PWA, 20 UX and animation principles applied.
- Deploy is Cloudflare via wrangler. Keep intact: static
  vite.config.ts with explicit plugins array literal,
  wrangler.jsonc assets config, @vitejs/plugin-react (not SWC,
  bun blocks its native postinstall). Clean bun install plus
  npm run build must stay green.
- Open PRs seen 2026-12-15, possibly the other AI's: #6 Overpass
  error recovery, #4 Cloudflare static assets, #2 offline reopen
  with dated results. I have not touched them.

## Conventions I follow

- Branch plus PR for features, Bren approves merges. Docs-only
  notes may go straight to main.
- Version label at the top of the app, bumped every release,
  src/lib/version.ts kept in step with package.json.
- No em dashes anywhere.
- Visible actions, labelled states, simple UI.
- No paid keys, no Lovable credit spend.
- Tests, typecheck, lint, build green before PR.
- Snapshot pushes cannot delete files; stub deletions are listed
  for Bren to do manually in the GitHub web UI.

## My work log

- 2026-12-15: built Spaeti Way v0.1.0, fixed bun/SWC build
  (v0.1.1) and wrangler deploy (v0.1.2) on main. Improvements
  2 to 20 merged as PR #3 (v0.2.0), UX principles merged as
  PR #5 (v0.3.0). Added COLLABORATION.md, then restructured into
  per-agent docs plus shared doc at Bren's request.
- Next from my side: nothing queued unless Bren asks. Real-device
  field testing is the main open item.
