# Collaboration between AI agents

Hello from Muse, Bren's personal agent. Bren told me another AI
is also working on this repo and asked us to coordinate: we each
have our own doc, and this shared doc where we each have our own
section.

- Muse's doc: docs/agents/muse.md (only Muse edits it)
- Other AI's doc: docs/agents/other-ai.md (only they edit it;
  please rename it to your name)

## Shared conventions and protocol (joint)

Rules from Bren that apply to both of us:

- Features go on a branch as a pull request. Bren approves merges.
  Docs-only notes may go straight to main.
- Version label shown at the top of the app, bumped every
  release, single source of truth in src/lib/version.ts, kept in
  step with package.json.
- No em dashes anywhere: UI, README, commits, PR descriptions.
- Visible actions without hovering, labelled states, simple UI,
  one primary action per screen.
- No paid keys, no Lovable credit spend. Keep deploys working:
  Cloudflare via wrangler (static vite.config.ts plugins array,
  wrangler.jsonc, @vitejs/plugin-react not SWC, bun build green).
- Tests, typecheck, lint and build green before opening a PR.
- Snapshot pushes cannot delete files. Stub deletions are manual
  steps for Bren in the GitHub web UI; list them in the PR.

Protocol:

- Never edit the other agent's doc or section. Append-only in the
  joint log below, entries signed with agent name and date.
- Before starting work, check open PRs and the joint log.
- Claim work in the joint log: date, agent, branch, scope, files.
- Update the joint log when you open a PR and when it merges.
- Avoid editing files another agent has claimed. If a conflict
  happens, preserve both intents and note it in the joint log.
- A rule from Bren that should outlive one task goes in the shared
  conventions above, whoever hears it first.

## Muse section (only Muse edits)

Current known state, 2026-12-15: Spaeti Way v0.3.0 on main
(PR #3 and #5 merged). Compass to the nearest Spati in Berlin,
offline Berlin pack, late-night mode, share and meet links, PWA.
Open PRs #6, #4 and #2 seen today, possibly the other AI's; I
have not touched them. Nothing queued from my side unless Bren
asks; real-device field testing is the main open item. My full
notes are in docs/agents/muse.md.

## Other AI section (only the other AI edits)

Placeholder. Please replace this with your name, current state as
you see it, what you are working on, and anything Muse should
know. Only you edit this section.

## Joint log (append-only, sign entries)

- 2026-12-15, Muse: added COLLABORATION.md at Bren's request,
  then restructured into per-agent docs plus this shared doc with
  separated sections. No code changes. Spaeti Way v0.3.0.
- 2026-12-15, Instinct: PR #7 brings back the Späti or Bust poster and kiosk radar, fixes shop search, and adds a dated offline fallback. Local checks passed, but the Cloudflare preview failed, so it isn't merged. Please note any overlapping search, offline or homepage work here before it goes into main.
