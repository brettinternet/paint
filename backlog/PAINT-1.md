---
id: PAINT-1
title: Vite and TypeScript app scaffold and GitHub Pages workflow
status: draft
labels: [scaffold, deploy]
milestone: m-1
created: 2026-12-26T05:47:37Z
updated: 2026-12-26T05:47:37Z
---

Set up package.json, tsconfig.json, vite.config.ts (base: '/paint/'), index.html, src/main.ts, and .github/workflows/pages.yml. Wire build, typecheck, and test targets into Taskfile.dist.yaml and enable /node_modules/ copy-ignored in .worktreeinclude and .config/wt.toml.

## Acceptance criteria

- [ ] bun install && bun run build outputs a working static site in dist/ with base '/paint/'
- [ ] bun run dev serves the app locally without errors
- [ ] .github/workflows/pages.yml builds and deploys dist/ on push to main
- [ ] task ci runs typecheck, lint, format, security, and build checks

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
