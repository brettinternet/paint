---
id: PAINT-14
title: Signaling strategy pinned in the room link
status: done
labels: [hardening, sync]
milestone: m-5
blocked_by: [PAINT-20, PAINT-21]
rank: q
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T11:29:28Z
---

Public Nostr relays can have a bad day. Trystero ships BitTorrent and MQTT strategies as separate packages, but peers on different strategies cannot find each other, so a client must never switch on its own. The strategy is part of the link (SPEC "Networking").

- `#room=<id>&via=torrent` or `&via=mqtt` selects that strategy package with a dynamic import, so unused strategies cost nothing. No `via` means Nostr.
- When the connection state is `failed` because every relay failed, the status message offers "Try another network". Accepting reopens the room with the next strategy and tells the user to share the link again.
- Share, Copy link, and the QR code always carry the current `via`.
- TURN is not part of this item; it comes from the relay Worker in M6.

## Acceptance criteria

- [x] `via=torrent` and `via=mqtt` each connect two browser contexts and sync; an unknown value uses Nostr and logs a warning. Verify: two browser contexts per strategy.
  Evidence: ran 39abf1380ed7: node /tmp/paint14-verifier/verify.mjs pair
- [x] Two contexts on different strategies do not connect, and nothing switches strategy without the user acting. Verify: two contexts, one with `via=torrent`, over 30 s.
  Evidence: ran 39abf1380ed7: node /tmp/paint14-verifier/verify.mjs mismatch
- [x] With every Nostr relay host blocked, the status offers "Try another network"; accepting adds `via` to the URL, and Share emits that URL. Verify: block the relay hosts in browser tooling.
  Evidence: ran 39abf1380ed7: sh -c 'node /tmp/paint14-verifier/verify.mjs blocked && node /tmp/paint14-verifier/verify.mjs phone && node /tmp/paint14-verifier/verify.mjs nostronly'
- [x] Strategy packages other than Nostr are absent from the entry chunk and the default networking chunk. Verify: inspect `dist/` chunks after `bun run build`.
  Evidence: ran 39abf1380ed7: sh -c 'bun run build >/dev/null 2>&1 && ! grep -lE "info_hash|tracker\.webtorrent|mqttjs_|broker\.emqx" dist/assets/index-*.js dist/assets/trystero-*.js && grep -lE "info_hash" dist/assets/*.js && grep -lE "mqttjs_" dist/assets/*.js'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 39abf1380ed7: task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 39abf1380ed7: sh -c '/Users/brett/.local/share/mise/installs/github-brettinternet-backlog/0.24.0/bl proof PAINT-14 --json | jq -e '\''[.data.entries[] | select(.list=="criteria") | .checked and .proof.kind=="ran" and .proof.state=="current"] | all'\'''
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 39abf1380ed7: sh -c '! git diff main...HEAD -- "*.test.ts" | grep -E "^-[^-]|^\+.*\.(skip|only|todo)\("'
