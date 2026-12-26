---
id: PAINT-50
title: License the agent package and add its npm release workflow
status: todo
labels: [deploy, tooling, docs]
milestone: m-8
blocked_by: [PAINT-44]
created: 2026-12-26T23:02:46Z
updated: 2026-12-26T23:02:46Z
---

Make the headless agent package (PAINT-44, `packages/agent/`) publishable: a license, the public package metadata, and a release workflow. The first publication itself needs the owner's npm account and is PAINT-51.

The first checklist entry is a decision only the owner can make, so this item waits until it is recorded. If the answer is "keep it unpublished", cancel this item and PAINT-51: nothing else depends on them, and the CLI still runs from a checkout (`task agent:build`).

### After the decision

- Add `LICENSE` at the repository root and in the package, and the `license` field in the root and package `package.json`. The repository has no license file today. `src/raster/font/LICENSE` (Spleen, BSD-2-Clause) stays as it is and keeps shipping in the package.
- In `packages/agent/package.json`: remove `"private": true`, set the confirmed `name`, `publishConfig.access: "public"`, and `repository: { type: "git", url: "git+https://github.com/brettinternet/paint.git", directory: "packages/agent" }`. npm trusted publishing requires the URL to match the repository exactly.
- `.github/workflows/agent.yml`: on tags `agent-v*`, check out, install the toolchain as the other workflows do (actions pinned by SHA), run `task agent:test` and `task agent:build`, fail unless the tag equals `agent-v` plus the package version, then `npm publish` from `packages/agent` with npm trusted publishing: `permissions: { id-token: write, contents: read }`, npm 11.5.1 or later, a GitHub-hosted runner, and no token secret. See https://docs.npmjs.com/trusted-publishers.
- README.md "Agents": the `npx -y @brettinternet/paint` form of the CLI and MCP configuration, and how to cut a release (bump the version, push the tag).

## Acceptance criteria

- [ ] Human: Choose the license for this repository and the published package (there is no LICENSE file today) and confirm the npm name. Options: MIT (recommended: permissive, and it matches Yjs and the BSD-2-Clause font), Apache-2.0, or keep the package unpublished (then cancel this item and PAINT-51). Record the license and the name (default @brettinternet/paint) as the evidence of this entry. Expected: this entry is checked with both recorded.
- [ ] LICENSE exists at the repository root and in packages/agent, both package.json files carry the license field, and the package is no longer private, with publishConfig.access public and the exact repository URL. Verify: sh -c "test -f LICENSE && cd packages/agent && npm pack --dry-run"
- [ ] .github/workflows/agent.yml publishes packages/agent on agent-v* tags with npm trusted publishing (id-token: write, no token secret), only after task agent:test and task agent:build pass and the tag matches the package version, with actions pinned by SHA. Verify: sh -c "rg -n \"id-token: write\" .github/workflows/agent.yml && mise exec -- task ci"
- [ ] README.md documents the npx form of the CLI and MCP configuration and how to cut a release. Verify: rg -n "npx -y" README.md

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
