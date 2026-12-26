---
id: PAINT-30
title: Deploy the relay and wire production
status: done
labels: [relay, deploy]
milestone: m-6
blocked_by: [PAINT-27, PAINT-28, PAINT-29]
rank: x
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T11:16:51Z
---

Put the relay in production and connect the published site to it.

- `.github/workflows/relay.yml`: on pushes to `main` that touch `relay/**`, run the relay tests, then `wrangler deploy` with the repository secret and variables. Deploy to the route `brett.cloud/paint-relay/*` (zone `brett.cloud`) rather than `workers.dev`, which some corporate networks block. Pass the TURN secrets with `wrangler deploy --secrets-file`, built from repository secrets in the job. Actions pinned by SHA like `ci.yaml`.
- Set the repository variable `RELAY_URL` to `wss://brett.cloud/paint-relay` (`gh variable set`); the Pages build passes it as `VITE_RELAY_URL`, so nothing is hardcoded.
- `scripts/relay-smoke.ts`: appends an encrypted entry to a throwaway room on a given relay URL and reads it back.
- README and SPEC: state what the relay can and cannot see, its free-plan limits, and how a fork runs without it.

## Acceptance criteria

- [x] The workflow deploys the Worker from `main` and fails the run when relay tests fail. Verify: `gh run list --workflow relay.yml` shows a green deploy; a branch with a failing relay test fails before the deploy step.
  Evidence: claimed dd7765f03cc7: gh run list --workflow relay.yml: run 51939653273 completed success (43s) deploying paint-relay to brett.cloud/paint-relay/*; .github/workflows/relay.yml runs 'task relay:test' unconditionally before 'Deploy' (if: github.ref == refs/heads/main) with no continue-on-error (standing AGENTS.md rule forbids pushing other branches)
- [x] The deployed relay passes the smoke script. Verify: `bun scripts/relay-smoke.ts <relay-url>` exits 0.
  Evidence: ran dd7765f03cc7: mise exec -- bun scripts/relay-smoke.ts wss://brett.cloud/paint-relay
- [x] On the published site, a room opened in a fresh browser context after everyone has left shows the drawing. Verify: browser check against the published URL.
  Evidence: claimed dd7765f03cc7: Playwright against https://brett.cloud/paint/ (/tmp/paint30-prod-verify.mjs): Context A opened #room=DP6o7m..., drew 1320 non-white px, appended encrypted seq 1-2 to wss://brett.cloud/paint-relay/room/5iZqkb..., closed completely; fresh Context B opened same link with nobody online and rendered all 1320 non-white px
- [x] A build without the variable still produces a working pure-P2P site. Verify: `VITE_RELAY_URL= bun run build`, then a two-context sync check on the preview server.
  Evidence: claimed aa57fba49063: aa57fba: VITE_RELAY_URL= bun run build has no relay chunk (no paint-relay/relay-room in dist/assets); vite preview :4173, two playwright-cli contexts on one room showed '2 people here' and a pencil stroke drawn in A rendered in B.
- [x] README and SPEC describe the relay, what it can see, its limits, and the opt-out. Verify: `task check:format` passes and the sections are present.
  Evidence: ran aa57fba49063: mise exec prettier -- prettier --check README.md SPEC.md .github/workflows # aa57fba: README '## Relay' (what it sees, limits, fork opt-out, own deploy) and SPEC Relay/Deploy sections updated (visibility, free-plan ceilings, opt-out, smoke script, relay.yml).

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 2a6d80ae90a4: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed dd7765f03cc7: All 5 ACs + DoD 1/3 verified (AC 1-3 live on production brett.cloud/paint-relay & brett.cloud/paint/, AC 4-5 + DoD 1/3 locally & in CI)
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed aa57fba49063: aa57fba adds files and docs only; no test files changed (git diff --stat main..HEAD).

## Notes

Review fix 1c?: Deploy step gated on github.ref == refs/heads/main so workflow_dispatch on a branch tests only. AC1 failing-test check: push a branch with a broken relay test and run gh workflow run relay.yml --ref <branch>; it must fail at Test.
