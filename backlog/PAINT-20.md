---
id: PAINT-20
title: Connection state, resume, and reconnect
status: done
labels: [sync, ui]
milestone: m-2
blocked_by: [PAINT-6, PAINT-17]
rank: e
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T10:10:35Z
---

Peer-to-peer fails silently and phones suspend background tabs. Make the connection state visible and make coming back instant (SPEC "Networking").

- One connection state derived from relay sockets, the peer set, Trystero errors, and `navigator.onLine`: `offline`, `connecting`, `alone` (relays up, nobody else here), `connected (n)`, `failed` (every relay failed, or a peer could not be reached).
- Shown in the status bar on the wide layout and as a compact indicator in the title bar on the phone layout, in plain words: "Looking for others…", "2 people here", "Offline: changes are saved on this device", "Can't reach Alex: their network blocks direct connections".
- On `visibilitychange` to visible, `pageshow` from the back/forward cache, and `online`: check relay sockets and peers, rejoin if they are dead, and exchange state vectors with every peer right away.
- Going hidden tears nothing down; the OS decides what survives.
- A dev hook kills the relay sockets and peer connections so resume can be tested without a phone.

## Acceptance criteria

- [x] The derivation yields each state from the right inputs, including `failed` for `relay-failed` and `peer-connect-failed`. Verify: `bun test src/sync` on the pure state function.
  Evidence: ran dcd11f84b2f4: mise exec -- bun test src/sync # src/sync/connection.test.ts covers offline, connecting, alone, connected(n), failed relay/peer
- [x] The indicator follows reality: offline with the network disabled, connecting, alone, connected with the right count. Verify: browser tooling toggling offline and opening a second context.
  Evidence: claimed dcd11f84b2f4: rebased dcd11f8, playwright-cli 2 contexts (/tmp/paint20/ac23.js, 2 runs): 'Looking for others…' at load -> 'Only you are here' ~1.0s -> second context -> both '2 people here' -> setOffline(true) -> 'Offline: changes are saved on this device' -> B closes -> 'Only you are here'
- [x] After the network is off for 30 s and back, two contexts reconnect and converge within 10 s without a reload, including edits each made while offline. Verify: two browser contexts with network toggling.
  Evidence: claimed dcd11f84b2f4: rebased dcd11f8, ac23.js x2: setOffline(true)+paint.killConnections() (emulated offline leaves WebRTC up), 30 s with edits on both (diverged: A a-offline,a1 / B a1,b-while-a-offline), setOffline(false) -> converged to a-offline,a1,b-while-a-offline in 504/755 ms, no reload
- [x] A tab whose sockets and peer connections were killed by the dev hook rejoins and converges within 5 s of `visibilitychange` to visible. Verify: dev hook, then dispatch the event; compare shape lists.
  Evidence: claimed dcd11f84b2f4: rebased dcd11f8, ac4.js 12/12 runs (incl. 75 s variant): paint.killConnections() on A, edits diverge, dispatch visibilitychange -> rejoin as fresh peer, JSON shape lists equal in 507-712 ms. Before the fix 4/9 runs took ~68 s (peers kept dead state for A's stable peer id)
- [x] The phone layout shows the state in the title bar without covering the canvas; the wide layout shows it in the status bar. Verify: screenshots at 390×844 and 1280×800.
  Evidence: claimed dcd11f84b2f4: rebased dcd11f8 (with PAINT-21 Share button), /tmp/paint20/phone-*.png at 390x844: title bar shows 'Just you'/'Offline' beside people count and Share, hidden when connected, tap shows full sentence, canvas box unchanged (y=51 h=722); wide-*.png at 1280x800: status bar 'Only you are here'/'2 people here', title indicator hidden

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran dcd11f84b2f4: task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ dcd11f8 (session 01a2b1cd-8784-768b-91be-a025557181c3): all 5 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed dcd11f84b2f4: git diff a6e7a89..dcd11f8 touches no existing test; adds src/sync/connection.test.ts only
