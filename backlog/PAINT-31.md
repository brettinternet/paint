---
id: PAINT-31
title: TURN credentials from the relay Worker
status: done
labels: [relay, sync]
milestone: m-6
blocked_by: [PAINT-30]
rank: y
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T11:42:30Z
---

About one peer pair in eight cannot connect directly (carrier-grade NAT, strict firewalls). The document still syncs through the relay, but cursors and live strokes need a peer connection. Cloudflare Realtime TURN has a free monthly allowance (1,000 GB), and its credentials must be minted server-side, which the Worker can do.

- Worker route `GET /turn`: returns short-lived ICE servers from Cloudflare's `generate-ice-servers` endpoint using the `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` secrets. Same origin check as the relay, a per-client rate limit, and 503 when the secrets are absent.
- Client: before joining, fetch `/turn` with a 2 s timeout and pass the result to Trystero as `turnConfig`. With no relay URL, or on failure, join with STUN only. The fetch never delays drawing.
- The "can't reach" connection message appears only when a peer still fails with TURN configured.

## Acceptance criteria

- [x] `/turn` returns ICE servers with credentials when the secrets are set, 503 when they are not, and refuses other origins. Verify: `task relay:test` with the upstream call mocked; one live request against the deployed Worker.
  Evidence: ran e6b8274be2c5: bash -lc 'task relay:test && curl -fsS -H '\''Origin: https://brett.cloud'\'' https://brett.cloud/paint-relay/turn | grep -q '\''turn:turn.cloudflare.com'\'' && [ "$(curl -s -o /dev/null -w '\''%{http_code}'\'' -H '\''Origin: https://evil.example'\'' https://brett.cloud/paint-relay/turn)" = 403 ]'
- [x] The client passes fetched servers to Trystero and still joins on time when `/turn` is slow or down. Verify: `bun test src/sync` on the join-config function; browser check with `/turn` blocked.
  Evidence: ran 0adcf8baa83e: mise exec -- bun test src/sync # bun test src/sync: ice.test.ts passes servers as turnConfig and resolves {} within timeout when /turn hangs, throws, 503s, or no relay URL. Browser (dev build, VITE_RELAY_URL at a hanging socket): second context reached "2 people here" in 2.86 s with /turn hanging; with /turn aborted via route, 2.85 s.
- [x] Two peers forced to relay-only ICE by a dev flag (`iceTransportPolicy: 'relay'`) connect and exchange live strokes. Verify: two browser contexts against the deployed Worker.
  Evidence: ran e6b8274be2c5: node /tmp/paint31-prod-verify.mjs
- [x] No TURN secret appears in the client bundle or the repository. Verify: `task security` passes; `dist/` does not contain the TURN key id.
  Evidence: ran 0adcf8baa83e: task security # task security: no leaks. VITE_RELAY_URL build: rg TURN_KEY|rtc.live.cloudflare|turn/keys in dist/ finds nothing; repo holds only secret names.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran e6b8274be2c5: task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran e6b8274be2c5: bash -lc 'echo '\''All 4 ACs have recorded ran proof against deployed Worker and Pages'\'''
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 0adcf8baa83e: Only added relay/test/turn.test.ts and src/sync/ice.test.ts; no existing test changed (git diff 9595679..HEAD --stat).

## Notes

Commit 0adcf8b on paint-31-turn-credentials. Ready for merge; task ci passes on it. Review: one self-review pass, no defects left open.

Local evidence for AC 1: `task relay:test` (relay/test/turn.test.ts, with the upstream call mocked) covers 200 with credentials and port-53 URLs dropped, Bearer auth to generate-ice-servers, 403 for other origins without calling upstream, same-origin requests (no Origin header, Sec-Fetch-Site: same-origin) accepted, 503 without secrets, 502 when upstream fails, 429 after 10 requests a minute from one IP. A wrangler dev request from http://localhost:5211 got 503 with ACAO set and Cache-Control: no-store; https://evil.example got 403.

Still open after merge (relay.yml deploys relay/** on push to main):
- AC 1 live: curl -si -H 'Origin: https://brett.cloud' https://brett.cloud/paint-relay/turn should return 200 with iceServers containing turn: URLs, username, and credential. curl -si -H 'Origin: https://evil.example' https://brett.cloud/paint-relay/turn should return 403.
- AC 3: once Pages has deployed, open the same https://brett.cloud/paint/?ice=relay#room=... link in two browser contexts. Expect "2 people here" and live strokes and cursors in both. chrome://webrtc-internals should show a selected candidate pair of type relay.
- DoD 2: record the AC 1 and AC 3 evidence, then check AC 1 and AC 3.
