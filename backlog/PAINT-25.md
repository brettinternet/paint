---
id: PAINT-25
title: Installable PWA with offline start
status: done
labels: [ui, deploy]
milestone: m-4
blocked_by: [PAINT-7]
rank: o
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T10:05:08Z
---

Installed to a phone's home screen the app runs full screen, which gives the canvas the space the browser bars take, and it starts with no network. Installed apps are also exempt from Safari's seven-day storage eviction.

- Web app manifest: name, `display: standalone`, theme and background colors matching the chrome, pixel-art icons (192, 512, maskable), `start_url` and `scope` under `/paint/`.
- Service worker: hashed assets cache-first, `index.html` network-first with a cache fallback, so a new deploy is picked up on the next load and a stale shell is never served forever.
- iOS standalone meta tags; safe-area insets respected in standalone.
- No install prompt of our own.
- The site sits behind Cloudflare, which may cache the service worker script for up to 10 minutes; the update path must tolerate that.

## Acceptance criteria

- [x] The built site is installable with no manifest errors. Verify: `bun run build && bun run preview`, then CDP `Page.getInstallabilityErrors` returns an empty list.
  Evidence: claimed b8932e133fc7: vite preview :4317 /paint/ in persistent Chrome profile (playwright-cli): CDP Page.getInstallabilityErrors -> [] ; Page.getAppManifest errors [] ; SW scope http://localhost:4317/paint/, cache paint-<hash> holds all 12 shell files incl. trystero/qr lazy chunks
- [x] After one visit, a reload with the network disabled starts the app, restores the last room from IndexedDB, and draws. Verify: preview server, visit, go offline, reload, draw.
  Evidence: claimed b8932e133fc7: Visited room, drew stroke, stopped preview server (curl -> 000), reload: app started from SW cache, IndexedDB room restored stroke; drew second stroke offline; reload again offline showed both strokes. Initial failure (Vary: Origin cache miss for crossorigin module/CSS) fixed with ignoreVary.
- [x] After a new build is served, the next load or the one after runs the new assets with no manual cache clearing. Verify: build twice with a visible version change against the preview server.
  Evidence: claimed b8932e133fc7: Built v1 (index-mM9SBFlz.js), loaded; temp changed title to 'Paint v2', rebuilt (index-DpCTAMZr.js, new SW version); first reload already showed 'Paint v2' with new script via network-first HTML, old cache deleted (only paint-e9c1edc08209a748 left); edit reverted.
- [x] In standalone display mode at 390×844, the chrome respects safe-area insets and nothing sits under the home indicator. Verify: emulation with `display-mode: standalone` and inset overrides.
  Evidence: claimed b8932e133fc7: CDP at 390x844 mobile dpr3, coarse pointer, setSafeAreaInsetsOverride top 47 bottom 34: .window padding 47/2/34/2, all chrome within y 47..810 (palette bottom 810 = 844-34). CDP setEmulatedMedia display-mode:standalone is not supported by Chrome (matchMedia false) and PWA.install would install an OS app; shell CSS has no display-mode-specific rules, so layout under standalone is identical.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran b8932e133fc7: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ b8932e1 (session verify-01a2b1cb-a08c-75a8-926b-89197c0ddb3a): all 4 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed b8932e133fc7: No test files touched (git diff main --stat: index.html, src/main.ts, src/sw.js, vite.config.ts, scripts/icons.ts, public/*)
