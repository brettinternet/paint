---
id: PAINT-18
title: Publish to GitHub Pages and verify the live site
status: todo
labels: [deploy]
milestone: m-1
blocked_by: [PAINT-1]
rank: "9"
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:44:01Z
---

Pages is enabled with source GitHub Actions, and the site address is `https://brett.cloud/paint/`: a project site under the owner's custom domain, proxied by Cloudflare. Agents push `main` under the standing instruction in AGENTS.md. This item proves the pipeline end to end once the scaffold exists, so every later item can rely on the published URL.

- Push `main` and watch the `pages.yml` run.
- Fix whatever the first real deploy exposes: workflow permissions, base path, missing assets.
- Cloudflare sits in front of Pages: confirm a second deploy is not hidden behind a stale cached shell.

## Acceptance criteria

- [ ] The `pages.yml` run for the latest `main` commit succeeds. Verify: `gh run list --workflow pages.yml --branch main --limit 1 --json conclusion --jq '.[0].conclusion'` prints `success`.
- [ ] `https://brett.cloud/paint/` returns 200 over HTTPS and every asset it references loads. Verify: `curl -sfI https://brett.cloud/paint/` exits 0; browser check with a clean console and no failed requests.
- [ ] The published page is a secure context with WebCrypto available. Verify: browser check that `isSecureContext` and `crypto.subtle` are truthy.
- [ ] A second deploy with a visible change is served within 10 minutes with no manual cache purge. Verify: push a change, then poll the URL until it references the new asset hash.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
