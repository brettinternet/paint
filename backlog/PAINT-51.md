---
id: PAINT-51
title: Publish the agent package to npm for the first time
status: done
labels: [deploy, needs-human]
milestone: m-8
blocked_by: [PAINT-50]
created: 2026-12-26T23:02:46Z
updated: 2026-12-27T02:24:34Z
---

Publish the headless agent package for the first time. Every step needs the owner's npm account, so the whole item is a human handoff; PAINT-50 has already added the license, the package metadata, and the release workflow.

npm trusted publishing can only be configured for a package that exists, which is why the first version is published by hand and later ones by the workflow. Do the steps in order.

## Acceptance criteria

- [x] Human: Publish the first version by hand so the package exists. Run: mise exec -- task agent:build && cd packages/agent && npm login && npm publish --access public. Expected: "npm view @brettinternet/paint version" prints the version in packages/agent/package.json.
  Evidence: ran 507f5908f4a0: mise exec node -- npm view @brettinternet/paint version # Published @brettinternet/paint@0.0.0 to npm; npm view returned 0.0.0
- [x] Human: On npmjs.com open the package, then Settings, Trusted publishing, GitHub Actions, and enter user brettinternet, repository paint, workflow agent.yml, allowing npm publish. Expected: the package settings list the trusted publisher.
  Evidence: Owner configured npm trusted publisher on @brettinternet/paint: GitHub Actions, user brettinternet, repo paint, workflow agent.yml, npm publish enabled
- [x] Human: Bump the version in packages/agent/package.json, commit, and push the tag agent-v<version>. Expected: the Agent workflow run is green and "npx -y @brettinternet/paint --help" prints the usage.
  Evidence: ran b4f62965df35: sh -c 'cd /tmp && mise exec node -- npx -y @brettinternet/paint --help | grep -q "^Usage: paint "' # Agent workflow run 52043679338 succeeded (published @brettinternet/paint@0.1.1 with Sigstore provenance logIndex 4595184345); npx -y @brettinternet/paint --help prints usage

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran b4f62965df35: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran b4f62965df35: sh -c 'bl proof PAINT-51 --json | jq -e "[.data.entries[] | select(.list==\"criteria\")] | length > 0 and all(.checked and .proof != null)"'
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed b4f62965df35: No tests modified, deleted, skipped, or weakened
