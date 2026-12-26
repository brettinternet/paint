---
id: PAINT-25
title: Installable PWA with offline start
status: todo
labels: [ui, deploy]
milestone: m-4
blocked_by: [PAINT-7]
rank: o
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:44:01Z
---

Installed to a phone's home screen the app runs full screen, which gives the canvas the space the browser bars take, and it starts with no network. Installed apps are also exempt from Safari's seven-day storage eviction.

- Web app manifest: name, `display: standalone`, theme and background colors matching the chrome, pixel-art icons (192, 512, maskable), `start_url` and `scope` under `/paint/`.
- Service worker: hashed assets cache-first, `index.html` network-first with a cache fallback, so a new deploy is picked up on the next load and a stale shell is never served forever.
- iOS standalone meta tags; safe-area insets respected in standalone.
- No install prompt of our own.
- The site sits behind Cloudflare, which may cache the service worker script for up to 10 minutes; the update path must tolerate that.

## Acceptance criteria

- [ ] The built site is installable with no manifest errors. Verify: `bun run build && bun run preview`, then CDP `Page.getInstallabilityErrors` returns an empty list.
- [ ] After one visit, a reload with the network disabled starts the app, restores the last room from IndexedDB, and draws. Verify: preview server, visit, go offline, reload, draw.
- [ ] After a new build is served, the next load or the one after runs the new assets with no manual cache clearing. Verify: build twice with a visible version change against the preview server.
- [ ] In standalone display mode at 390×844, the chrome respects safe-area insets and nothing sits under the home indicator. Verify: emulation with `display-mode: standalone` and inset overrides.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
