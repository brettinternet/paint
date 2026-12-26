---
id: PAINT-29
title: Cloudflare account, tokens, and repository secrets
status: todo
labels: [relay, needs-human]
milestone: m-6
rank: w
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:44:01Z
---

Only the owner can create tokens. `brett.cloud` is already proxied by Cloudflare, so the account exists, and `PAGES_ORIGIN` is already set. These values let CI deploy the relay Worker to a route on that zone and mint TURN credentials. Nothing before M6 reads them, but setting them early means no agent ever waits. Everything is on the free plan.

## Acceptance criteria

- [ ] Human: store the Cloudflare account id (Workers & Pages, right-hand sidebar) as a repository variable: `gh variable set CLOUDFLARE_ACCOUNT_ID --body <id>`. Expected: `gh variable list` shows it.
- [ ] Human: create an API token from the "Edit Cloudflare Workers" template with Account Resources set to your account and Zone Resources set to `brett.cloud`, then run `gh secret set CLOUDFLARE_API_TOKEN` and paste it. Expected: `gh secret list` shows it.
- [ ] Human: in the dashboard under Realtime → TURN Server, create a TURN key, then run `gh secret set TURN_KEY_ID` and `gh secret set TURN_KEY_API_TOKEN` and paste the two values. Expected: `gh secret list` shows both.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
