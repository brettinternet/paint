---
id: PAINT-47
title: Publish browser presence to the relay so headless agents can see people
status: draft
labels: [relay, sync, deferred]
milestone: m-8
blocked_by: [PAINT-45]
created: 2026-12-26T22:47:36Z
updated: 2026-12-26T22:47:36Z
---

Deferred follow-up to PAINT-45, which is one-way: browsers see a headless agent, but the agent cannot see people. Publishing each browser's presence to the relay would let an independent agent know who is in the room, where they are looking, and what they say in cursor chat ("add a database box here").

### Why it is deferred

The relay runs on Cloudflare's free plan. A Durable Object is billed for duration whenever a handler runs, and the daily allowance (13,000 GB-s, about 28 hours of one 128 MB object awake) is shared by every room. Browser presence today is a 30 Hz peer-to-peer stream; sending even a slice of it through the relay keeps objects awake for as long as people move.

### Design sketch (to refine before promoting)

- Reuse PAINT-45's presence frame unchanged: the relay already stores and replays one blob per socket.
- A browser publishes only while a relay-only participant is present (it knows from the presence it receives), and only name, color, viewport center, last cursor, and chat. At most one frame per 5 s, sent on change, never on a timer.
- Now that browsers publish too, a person reachable both peer to peer and through the relay must be listed once: carry the Trystero peer id in the payload and prefer the peer-to-peer entry.
- Headless: a `get_people` tool, and people's chat delivered through `wait_for_change`.
- Measure the relay's request and duration use with one agent and three active people for an hour before shipping, and record it in SPEC.md.

## Acceptance criteria

- [ ] Browsers publish presence to the relay only while a relay-only participant is present, at most one frame per 5 s, on change and never on a timer.
- [ ] A headless agent can list the people in a room (name, color, viewport center, last cursor) and receives their cursor chat; a person reachable both peer to peer and through the relay is listed once.
- [ ] Relay requests and duration measured for one agent and three active people over an hour are recorded in SPEC.md and fit the free plan with the headroom stated there.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
