---
id: PAINT-18
title: Publish the repository and enable GitHub Pages
status: todo
labels: [deploy, needs-human]
milestone: m-1
blocked_by: [PAINT-1]
rank: "9"
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

The repository has no remote, and agents do not push or change repository settings on their own. The owner does these once; everything that needs a live URL (real-device pass, relay origin check) waits on it.

## Acceptance criteria

- [ ] Human: create the GitHub repository and push `main` (`gh repo create paint --public --source . --push`). Expected: `git remote -v` shows `origin` and the CI workflow run is green. Record the repository URL.
- [ ] Human: set Settings → Pages → Source to "GitHub Actions". Expected: the `pages.yml` run for `main` succeeds (`gh run list --workflow pages.yml`).
- [ ] Human: open the published URL on a desktop and a phone. Expected: the app loads under `/paint/` with no console errors. Record the Pages origin (for example `https://<user>.github.io`).

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
