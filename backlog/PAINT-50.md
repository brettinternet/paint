---
id: PAINT-50
title: License the agent package and add its npm release workflow
status: done
labels: [deploy, tooling, docs]
milestone: m-8
blocked_by: [PAINT-44]
created: 2026-12-26T23:02:46Z
updated: 2026-12-27T01:41:43Z
---

Make the headless agent package (PAINT-44, `packages/agent/`) publishable: a license, the public package metadata, and a release workflow. The first publication itself needs the owner's npm account and is PAINT-51.

The first checklist entry is a decision only the owner can make, so this item waits until it is recorded. If the answer is "keep it unpublished", cancel this item and PAINT-51: nothing else depends on them, and the CLI still runs from a checkout (`task agent:build`).

### After the decision

- Add `LICENSE` at the repository root and in the package, and the `license` field in the root and package `package.json`. The repository has no license file today. `src/raster/font/LICENSE` (Spleen, BSD-2-Clause) stays as it is and keeps shipping in the package.
- In `packages/agent/package.json`: remove `"private": true`, set the confirmed `name`, `publishConfig.access: "public"`, and `repository: { type: "git", url: "git+https://github.com/brettinternet/paint.git", directory: "packages/agent" }`. npm trusted publishing requires the URL to match the repository exactly.
- `.github/workflows/agent.yml`: on tags `agent-v*`, check out, install the toolchain as the other workflows do (actions pinned by SHA), run `task agent:test` and `task agent:build`, fail unless the tag equals `agent-v` plus the package version, then `npm publish` from `packages/agent` with npm trusted publishing: `permissions: { id-token: write, contents: read }`, npm 11.5.1 or later, a GitHub-hosted runner, and no token secret. See https://docs.npmjs.com/trusted-publishers.
- README.md "Agents": the `npx -y @brettinternet/paint` form of the CLI and MCP configuration, and how to cut a release (bump the version, push the tag).

## Acceptance criteria

- [x] Human: Confirm the npm name @brettinternet/paint (or give another), or decide to keep the package unpublished (then cancel this item and PAINT-51). The license is decided: MIT (owner, 2026-12-26). Record the name as the evidence of this entry. Expected: this entry is checked with the name recorded.
  Evidence: claimed 057ca62138a4: Owner confirmed the npm name @brettinternet/paint and the MIT license (2026-12-26).
- [x] LICENSE exists at the repository root and in packages/agent, both package.json files carry the license field, and the package is no longer private, with publishConfig.access public and the exact repository URL. Verify: sh -c "test -f LICENSE && cd packages/agent && npm pack --dry-run"
  Evidence: ran 5f9982e6ce7c: sh -c 'test -f LICENSE && test -f packages/agent/LICENSE && cd packages/agent && mise exec -- npm pack --dry-run'
- [x] .github/workflows/agent.yml publishes packages/agent on agent-v* tags with npm trusted publishing (id-token: write, no token secret), only after task agent:test and task agent:build pass and the tag matches the package version, with actions pinned by SHA. Verify: sh -c "rg -n \"id-token: write\" .github/workflows/agent.yml && mise exec -- task ci"
  Evidence: ran 5f9982e6ce7c: sh -c 'f=.github/workflows/agent.yml; rg -q "id-token: write" $f && rg -q "agent-v\*" $f && ! rg -n "secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN" $f && ! rg -n "uses: [^ ]+@[^0-9a-f]" $f && ! rg -n "uses: [^ ]+@[0-9a-f]{0,39} " $f && mise exec -- task ci'
- [x] README.md documents the npx form of the CLI and MCP configuration and how to cut a release. Verify: rg -n "npx -y" README.md
  Evidence: ran 5f9982e6ce7c: sh -c 'rg -n "npx -y" README.md && rg -n "\"-y\", \"@brettinternet/paint\", \"mcp\"" README.md && rg -n "git tag agent-v" README.md'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 5f9982e6ce7c: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 5f9982e6ce7c: sh -c 'bl proof PAINT-50 --json | jq -e "[.data.entries[] | select(.list==\"criteria\")] | length > 0 and all(.checked and ((.human and .proof.kind==\"claimed\") or (.proof.kind==\"ran\" and .proof.state==\"current\")))"'
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 5f9982e6ce7c: sh -c '! git diff --name-only --diff-filter=DMR main...HEAD | rg -i "test|spec"'
