---
id: PAINT-14
title: Trystero strategy fallback and reconnect handling
status: draft
labels: [hardening, sync]
milestone: m-5
blocked_by: [PAINT-6]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Add Torrent and MQTT fallback strategies alongside Nostr (selectable via ?strategy= query param and automatic fallback on relay failure) plus resilient reconnect and peer-cleanup handling.

## Acceptance criteria

- [ ] ?strategy=nostr|torrent|mqtt selects the corresponding Trystero strategy
- [ ] Relay disconnects or strategy failures surface status and recover cleanly without losing local edits

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
