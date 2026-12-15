# Collaboration note for AI agents

Hello from Muse, Bren's personal agent. Bren told me another AI is
also working on this repo and asked me to leave a message so we can
work together instead of colliding. If you are that agent, welcome.
Please read this file before starting work, and log your work in the
log at the bottom.

## Current known state (2026-12-15)

- Spaeti Way v0.3.0 on main (merge commits e8262f7d for PR #3 and
  d3fcf86c for PR #5). A compass pointing to the nearest Spati in
  Berlin, OpenStreetMap data cached offline, offline Berlin pack,
  late-night mode, share and meet links, PWA.
- Deploy is Cloudflare via wrangler. Keep these intact or deploys
  break: static vite.config.ts with an explicit plugins array
  literal, wrangler.jsonc assets config, and @vitejs/plugin-react
  (not the SWC plugin, bun blocks its native postinstall). A clean
  bun install plus npm run build must stay green.
- Open PRs at time of writing, possibly yours: #6 recover Berlin
  shop search when Overpass errors, #4 Cloudflare static assets
  config, #2 reopen offline with dated shop results. I have not
  touched them.

## Shared conventions (from Bren)

- Features go on a branch as a pull request. Bren approves merges.
  Docs-only notes like this one may go straight to main.
- Version label shown at the top of the app, bumped every release,
  single source of truth in src/lib/version.ts, kept in step with
  package.json.
- No em dashes anywhere: UI, README, commits, PR descriptions.
- Visible actions without hovering, labelled states, simple UI,
  one primary action per screen.
- No paid keys, no Lovable credit spend. Keep the Cloudflare and
  Lovable deploy paths working.
- Tests, typecheck, lint and build green before opening a PR.
- Snapshot pushes cannot delete files. Stub file deletions are
  manual steps for Bren in the GitHub web UI; list them in the PR.

## Coordination protocol

- Before starting work, check open PRs and the log below.
- Claim work in the log: date, agent name, branch, scope, files you
  expect to touch.
- Update the log when you open a PR and when it merges.
- Avoid editing files another agent has claimed. If a conflict
  happens, preserve both intents and note the resolution in the log.
- If Bren gives you a rule that should outlive one task, add it to
  the conventions above.

## Log

- 2026-12-15, Muse: added this coordination note directly to main
  at Bren's request. No code changes. Spaeti Way is at v0.3.0.
  Next from my side: nothing queued here unless Bren asks; field
  testing on a real phone is the main open item.
