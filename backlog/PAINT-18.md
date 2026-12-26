---
id: PAINT-18
title: Publish to GitHub Pages and verify the live site
status: done
labels: [deploy]
milestone: m-1
blocked_by: [PAINT-1]
rank: "9"
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T08:03:46Z
---

Pages is enabled with source GitHub Actions, and the site address is `https://brett.cloud/paint/`: a project site under the owner's custom domain, proxied by Cloudflare. Agents push `main` under the standing instruction in AGENTS.md. This item proves the pipeline end to end once the scaffold exists, so every later item can rely on the published URL.

- Push `main` and watch the `pages.yml` run.
- Fix whatever the first real deploy exposes: workflow permissions, base path, missing assets.
- Cloudflare sits in front of Pages: confirm a second deploy is not hidden behind a stale cached shell.

## Acceptance criteria

- [x] The `pages.yml` run for the latest `main` commit succeeds. Verify: `gh run list --workflow pages.yml --branch main --limit 1 --json conclusion --jq '.[0].conclusion'` prints `success`.
  Evidence: independent verify @0a26893: gh run list --workflow pages.yml --branch main --limit 1 --json conclusion,headSha # headSha 0a2689388a47 (== HEAD == origin/main), conclusion success
- [x] `https://brett.cloud/paint/` returns 200 over HTTPS and every asset it references loads. Verify: `curl -sfI https://brett.cloud/paint/` exits 0; browser check with a clean console and no failed requests.
  Evidence: independent verify @0a26893: curl -sfI https://brett.cloud/paint/ exit 0 (HTTP/2 200); every /paint/ src/href in served HTML curl -sf 200; playwright-cli fresh session: index.html, index-DzW4NKle.js, index-CIvZAyXm.css, favicon.svg, pixelify-sans-700 woff2 all 200. Only failed request/console error is Cloudflare-edge-injected static.cloudflareinsights.com beacon (ERR_CERT_AUTHORITY_INVALID: local DNS sinkholes it to 0.0.0.0); same URL via real IP 104.16.79.73 returns 200
- [x] The published page is a secure context with WebCrypto available. Verify: browser check that `isSecureContext` and `crypto.subtle` are truthy.
  Evidence: claimed 0a2689388a47: browser eval on https://brett.cloud/paint/ (chrome-devtools and clean playwright-cli): isSecureContext=true, !!crypto.subtle=true
- [x] A second deploy with a visible change is served within 10 minutes with no manual cache purge. Verify: push a change, then poll the URL until it references the new asset hash.
  Evidence: claimed 0a2689388a47: second deploy 0a26893 (PAINT-8) after 9a16784/dfba719: run finished 07:59:58Z; poll at 08:00:05Z already served assets/index-DzW4NKle.js (prev index-CzqjRlrz.js), no manual purge. HTML cache-control max-age=600 so worst case <=10 min.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: independent verify @0a26893: mise exec -- task ci exit 0
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Verify: PASS @ 0a26893 (all 4 ACs independently verified against live https://brett.cloud/paint/)
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 0a2689388a47: no files changed on branch; HEAD == main 0a26893; no tests touched
