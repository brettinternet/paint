---
id: PAINT-20
title: Connection state, resume, and reconnect
status: todo
labels: [sync, ui]
milestone: m-2
blocked_by: [PAINT-6, PAINT-17]
rank: e
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

Peer-to-peer fails silently and phones suspend background tabs. Make the connection state visible and make coming back instant (SPEC "Networking").

- One connection state derived from relay sockets, the peer set, Trystero errors, and `navigator.onLine`: `offline`, `connecting`, `alone` (relays up, nobody else here), `connected (n)`, `failed` (every relay failed, or a peer could not be reached).
- Shown in the status bar on the wide layout and as a compact indicator in the title bar on the phone layout, in plain words: "Looking for others…", "2 people here", "Offline: changes are saved on this device", "Can't reach Alex: their network blocks direct connections".
- On `visibilitychange` to visible, `pageshow` from the back/forward cache, and `online`: check relay sockets and peers, rejoin if they are dead, and exchange state vectors with every peer right away.
- Going hidden tears nothing down; the OS decides what survives.
- A dev hook kills the relay sockets and peer connections so resume can be tested without a phone.

## Acceptance criteria

- [ ] The derivation yields each state from the right inputs, including `failed` for `relay-failed` and `peer-connect-failed`. Verify: `bun test src/sync` on the pure state function.
- [ ] The indicator follows reality: offline with the network disabled, connecting, alone, connected with the right count. Verify: browser tooling toggling offline and opening a second context.
- [ ] After the network is off for 30 s and back, two contexts reconnect and converge within 10 s without a reload, including edits each made while offline. Verify: two browser contexts with network toggling.
- [ ] A tab whose sockets and peer connections were killed by the dev hook rejoins and converges within 5 s of `visibilitychange` to visible. Verify: dev hook, then dispatch the event; compare shape lists.
- [ ] The phone layout shows the state in the title bar without covering the canvas; the wide layout shows it in the status bar. Verify: screenshots at 390×844 and 1280×800.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
