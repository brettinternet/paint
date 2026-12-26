---
id: PAINT-1
title: Vite and TypeScript app scaffold and GitHub Pages workflow
status: todo
labels: [scaffold, deploy]
milestone: m-1
rank: 0h
created: 2026-12-26T05:47:37Z
updated: 2026-12-26T06:27:53Z
---

Stand up the static app so every later item has a build, a test runner, and a deploy target.

Scope:

- `package.json` (bun), strict `tsconfig.json`, `vite.config.ts` with `base: '/paint/'`, `index.html`, `src/main.ts`.
- Taskfile targets `dev`, `build`, `typecheck`, and `test` (`bun test`); `task ci` gains typecheck, test, and build. CI installs what those need.
- `.github/workflows/pages.yml`: build with the pinned mise toolchain, publish `dist/` with `actions/upload-pages-artifact` and `actions/deploy-pages` on push to `main`, actions pinned by SHA like `ci.yaml`.
- Enable the `/node_modules/` copy-ignored entries in `.worktreeinclude` and `.config/wt.toml`.
- Mobile baseline in `index.html`, so no later item retrofits it: viewport meta `width=device-width, initial-scale=1, viewport-fit=cover`; an app root sized `100dvh` with `overscroll-behavior: none` and `touch-action: none`; static title, description, and Open Graph tags with a placeholder preview image (SPEC "Sharing").

Out of scope: drawing, chrome, networking. The repository has no remote yet, so the live deploy is verified in the "Publish the repository" item, not here.

## Acceptance criteria

- [ ] `bun install && bun run build` writes a static site to `dist/` whose asset URLs start with `/paint/`. Verify: `bun run build && grep -q '/paint/assets/' dist/index.html`.
- [ ] `bun run dev` serves the app with a clean console and a root element that fills the viewport. Verify: open the dev URL in a browser, read the console, measure the root with `getBoundingClientRect`.
- [ ] `task ci` runs security, lint, format, typecheck, unit tests, and build, and fails when any of them fails. Verify: `task ci` exits 0; with a deliberate type error it exits non-zero.
- [ ] `pages.yml` builds and deploys `dist/` on push to `main` with SHA-pinned actions and the least permissions Pages needs. Verify: `task check:format` passes and every `uses:` line in the workflow carries a 40-character SHA.
- [ ] On a 390×844 touch-emulated viewport the page does not scroll, bounce, or pinch-zoom. Verify: device emulation; after scroll and pinch gestures `document.scrollingElement.scrollTop` is 0 and `visualViewport.scale` is 1.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
