# Decisions

Architectural decisions and non-obvious external constraints for `mise`. Record
constraints here rather than in inline code comments (`mise/no-comments`).

## 2026-12-08 — Local-first SQLite with zero external accounts

- Data lives in a local SQLite database (`data/mise.db`) via Node's built-in
  `node:sqlite` module, served by one local Express 5 process (`127.0.0.1:3847`).
- Outbound network requests are strictly read-only public fetches (recipe URL
  imports and public Irish supermarket price lookups) guarded against SSRF
  (blocking private, loopback, link-local, and tailnet hosts) with clean local
  fallbacks.

## 2026-12-08 — Deterministic trust-pyramid guardrails

- Strict layer import boundaries (`src/shared/` -> no client/server; `src/client/`
  and `src/server/` cannot cross-import), zero inline comments across `src/`,
  `tests/`, and `scripts/`, zero lint/type suppressions, and confined client
  hooks/timers are enforced by `eslint.config.mjs`,
  `eslint-rules/mise-guardrails.mjs`, and `tests/invariants.test.ts`.
- `src/client/download.ts` is the sole explicit allowlist for a blob/print
  cleanup timer outside `src/client/hooks/`.

## 2026-12-10 — CI runs lint and ephemeral runtime verification

- `.github/workflows/ci.yml` executes `npm run lint`, `npm run typecheck`,
  `npm test`, `npm run build`, and `npm run verify:runtime` so every pull request
  proves static guardrails, unit/property invariants, production bundle build,
  and end-to-end loopback API/DB flows.
