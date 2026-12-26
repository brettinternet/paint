---
id: PAINT-30
title: Deploy the relay and wire production
status: todo
labels: [relay, deploy]
milestone: m-6
blocked_by: [PAINT-27, PAINT-28, PAINT-29]
rank: x
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:44:01Z
---

Put the relay in production and connect the published site to it.

- `.github/workflows/relay.yml`: on pushes to `main` that touch `relay/**`, run the relay tests, then `wrangler deploy` with the repository secret and variables. Deploy to the route `brett.cloud/paint-relay/*` (zone `brett.cloud`) rather than `workers.dev`, which some corporate networks block. Pass the TURN secrets with `wrangler deploy --secrets-file`, built from repository secrets in the job. Actions pinned by SHA like `ci.yaml`.
- Set the repository variable `RELAY_URL` to `wss://brett.cloud/paint-relay` (`gh variable set`); the Pages build passes it as `VITE_RELAY_URL`, so nothing is hardcoded.
- `scripts/relay-smoke.ts`: appends an encrypted entry to a throwaway room on a given relay URL and reads it back.
- README and SPEC: state what the relay can and cannot see, its free-plan limits, and how a fork runs without it.

## Acceptance criteria

- [ ] The workflow deploys the Worker from `main` and fails the run when relay tests fail. Verify: `gh run list --workflow relay.yml` shows a green deploy; a branch with a failing relay test fails before the deploy step.
- [ ] The deployed relay passes the smoke script. Verify: `bun scripts/relay-smoke.ts <relay-url>` exits 0.
- [ ] On the published site, a room opened in a fresh browser context after everyone has left shows the drawing. Verify: browser check against the published URL.
- [ ] A build without the variable still produces a working pure-P2P site. Verify: `VITE_RELAY_URL= bun run build`, then a two-context sync check on the preview server.
- [ ] README and SPEC describe the relay, what it can see, its limits, and the opt-out. Verify: `task check:format` passes and the sections are present.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
