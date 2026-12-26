---
id: PAINT-1
title: Vite and TypeScript app scaffold and GitHub Pages workflow
status: done
labels: [scaffold, deploy]
milestone: m-1
rank: 0h
created: 2026-12-26T05:47:37Z
updated: 2026-12-26T07:43:32Z
---

Stand up the static app so every later item has a build, a test runner, and a deploy target.

Scope:

- `package.json` (bun), strict `tsconfig.json`, `vite.config.ts` with `base: '/paint/'`, `index.html`, `src/main.ts`.
- Runtimes: bun is the package manager, script runner, and unit-test runner. Pin Node in `mise.toml` too and install it in CI. Vite's CLI follows its Node shebang when Node is on PATH, so without the pin it runs on Node locally and on Bun in CI; Wrangler (M6) requires Node outright.
- Taskfile targets `dev`, `build`, `typecheck`, and `test` (`bun test`); `task ci` gains typecheck, test, and build. CI installs what those need.
- `.github/workflows/pages.yml`: build with the pinned mise toolchain, publish `dist/` with `actions/upload-pages-artifact` and `actions/deploy-pages` on push to `main`, actions pinned by SHA like `ci.yaml`.
- Mobile baseline in `index.html`, so no later item retrofits it: viewport meta `width=device-width, initial-scale=1, viewport-fit=cover`; an app root sized `100dvh` with `overscroll-behavior: none` and `touch-action: none`; static title, description, and Open Graph tags with a placeholder preview image (SPEC "Sharing").

Out of scope: drawing, chrome, networking. The first live deploy is verified in PAINT-18. The site is published at `https://brett.cloud/paint/`; use that for absolute Open Graph URLs.

## Acceptance criteria

- [x] `bun install && bun run build` writes a static site to `dist/` whose asset URLs start with `/paint/`. Verify: `bun run build && grep -q '/paint/assets/' dist/index.html`.
  Evidence: 6a3350f: 'bun install && bun run build && grep -q /paint/assets/ dist/index.html' exit 0; dist/index.html src=/paint/assets/index-*.js, href=/paint/favicon.svg
- [x] `bun run dev` serves the app with a clean console and a root element that fills the viewport. Verify: open the dev URL in a browser, read the console, measure the root with `getBoundingClientRect`.
  Evidence: 6a3350f: task dev -> http://localhost:5173/paint/; Chrome DevTools: console only [vite] connecting/connected debug lines, all requests 200 (favicon added); #app getBoundingClientRect 1377x1108 == innerWidth x innerHeight
- [x] `task ci` runs security, lint, format, typecheck, unit tests, and build, and fails when any of them fails. Verify: `task ci` exits 0; with a deliberate type error it exits non-zero.
  Evidence: 6a3350f: task ci (security, check:code/scripts/format, typecheck, test, build) exit 0; with 'export const typeErrorProbe: number = "x"' in src/main.ts task ci failed at typecheck (TS2322, exit 201), probe reverted
- [x] `pages.yml` builds and deploys `dist/` on push to `main` with SHA-pinned actions and the least permissions Pages needs. Verify: `task check:format` passes and every `uses:` line in the workflow carries a 40-character SHA.
  Evidence: 6a3350f: task check:format passes; pages.yml uses: checkout@3d3c42e5aac5ba805825da76410c181273ba90b1, mise-action@236a21c3b91f5db6d4e174b348674a0f0caac06d, upload-pages-artifact@184611a949513b20f61dfa428290541c8711cfdf, deploy-pages@368f82528645a54fb793d4d04e342629a3f51346; workflow permissions {}, build contents:read, deploy pages:write + id-token:write; push to main only
- [x] On a 390×844 touch-emulated viewport the page does not scroll, bounce, or pinch-zoom. Verify: device emulation; after scroll and pinch gestures `document.scrollingElement.scrollTop` is 0 and `visualViewport.scale` is 1.
  Evidence: 6a3350f: Playwright 390x844 isMobile+hasTouch dsf3, CDP Input.synthesizeScrollGesture (up/down 500px, touch) and synthesizePinchGesture scale 3: scrollTop 0, visualViewport.scale 1, root 390x844. Control with touch-action:auto override reached scale 3, proving the probe detects regressions

- [x] Third-party CLIs run on the same pinned Node locally and in CI. Verify: `mise ls --current` lists both `node` and `bun`, and the toolchain step in `ci.yaml` and `pages.yml` installs both.
  Evidence: 6a3350f: 'mise ls --current' lists node 26.15.1 and bun 1.4.5 from mise.toml; 'mise exec -- node -v' v26.15.1; ci.yaml and pages.yml mise-action install_args include node and bun

## Definition of done

- [x] task ci passes on the final commit
  Evidence: task ci exit 0 on clean tree at 6a3350f (branch tip; rerun on main after merge is the supervisor's)
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Verify: PASS @ 6a3350f (all 6 ACs independently verified)
- [x] No test was deleted, skipped, or weakened
  Evidence: git diff fa19610..6a3350f touches no test files; no tests existed before
