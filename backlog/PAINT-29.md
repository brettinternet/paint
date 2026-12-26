---
id: PAINT-29
title: Cloudflare account, tokens, and repository secrets
status: todo
labels: [relay, needs-human]
milestone: m-6
blocked_by: [PAINT-18]
rank: w
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

Only the owner can create accounts and secrets. These steps unblock deploying the relay and minting TURN credentials. Everything is on Cloudflare's free plan.

## Acceptance criteria

- [ ] Human: create or pick a Cloudflare account on the Free plan and store its account id as a repository variable (`gh variable set CLOUDFLARE_ACCOUNT_ID --body <id>`). Expected: `gh variable list` shows it.
- [ ] Human: create an API token from the "Edit Cloudflare Workers" template scoped to that account and store it (`gh secret set CLOUDFLARE_API_TOKEN`). Expected: `gh secret list` shows it.
- [ ] Human: in the Cloudflare dashboard under Realtime → TURN Server, create a TURN key and store its id and token (`gh secret set TURN_KEY_ID`, `gh secret set TURN_KEY_API_TOKEN`). Expected: `gh secret list` shows both.
- [ ] Human: store the Pages origin recorded in "Publish the repository" as a repository variable (`gh variable set PAGES_ORIGIN --body https://<user>.github.io`). Expected: `gh variable list` shows it; the Worker's origin check reads it at deploy.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
