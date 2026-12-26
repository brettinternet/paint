---
id: PAINT-31
title: TURN credentials from the relay Worker
status: todo
labels: [relay, sync]
milestone: m-6
blocked_by: [PAINT-30]
rank: y
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

About one peer pair in eight cannot connect directly (carrier-grade NAT, strict firewalls). The document still syncs through the relay, but cursors and live strokes need a peer connection. Cloudflare Realtime TURN has a free monthly allowance (1,000 GB), and its credentials must be minted server-side, which the Worker can do.

- Worker route `GET /turn`: returns short-lived ICE servers from Cloudflare's `generate-ice-servers` endpoint using the `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` secrets. Same origin check as the relay, a per-client rate limit, and 503 when the secrets are absent.
- Client: before joining, fetch `/turn` with a 2 s timeout and pass the result to Trystero as `turnConfig`. With no relay URL, or on failure, join with STUN only. The fetch never delays drawing.
- The "can't reach" connection message appears only when a peer still fails with TURN configured.

## Acceptance criteria

- [ ] `/turn` returns ICE servers with credentials when the secrets are set, 503 when they are not, and refuses other origins. Verify: `task relay:test` with the upstream call mocked; one live request against the deployed Worker.
- [ ] The client passes fetched servers to Trystero and still joins on time when `/turn` is slow or down. Verify: `bun test src/sync` on the join-config function; browser check with `/turn` blocked.
- [ ] Two peers forced to relay-only ICE by a dev flag (`iceTransportPolicy: 'relay'`) connect and exchange live strokes. Verify: two browser contexts against the deployed Worker.
- [ ] No TURN secret appears in the client bundle or the repository. Verify: `task security` passes; `dist/` does not contain the TURN key id.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
