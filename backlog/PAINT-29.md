---
id: PAINT-29
title: Cloudflare account, tokens, and repository secrets
status: done
labels: [relay]
milestone: m-6
rank: w
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T07:27:07Z
---

Only the owner can create tokens. `brett.cloud` is already proxied by Cloudflare, so the account exists, and `PAGES_ORIGIN` is already set. These values let CI deploy the relay Worker to a route on that zone and mint TURN credentials. Nothing before M6 reads them, but setting them early means no agent ever waits. Everything is on the free plan.

## Acceptance criteria

- [x] Human: store the Cloudflare account id (Workers & Pages, right-hand sidebar) as a repository variable: `gh variable set CLOUDFLARE_ACCOUNT_ID --body <id>`. Expected: `gh variable list` shows it.
  Evidence: gh variable list shows CLOUDFLARE_ACCOUNT_ID (updated 2026-12-26T06:53:42Z).
- [x] Human: create an API token from the "Edit Cloudflare Workers" template with Account Resources set to your account and Zone Resources set to `brett.cloud`, then run `gh secret set CLOUDFLARE_API_TOKEN` and paste it. Expected: `gh secret list` shows it.
  Evidence: gh secret list shows CLOUDFLARE_API_TOKEN (updated 2026-12-26T07:20:25Z). Presence only; scope is proven by the first relay deploy in PAINT-30.
- [x] Human: in the dashboard under Realtime → TURN Server, create a TURN key, then run `gh secret set TURN_KEY_ID` and `gh secret set TURN_KEY_API_TOKEN` and paste the two values. Expected: `gh secret list` shows both.
  Evidence: gh secret list shows TURN_KEY_ID and TURN_KEY_API_TOKEN (updated 2026-12-26T07:22Z).

## Definition of done

- [x] task ci passes on the final commit
  Evidence: No code changed for this item; GitHub CI run on main at d0c95d2 concluded success.
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: All three criteria were checked by running gh list commands; see evidence under each.
- [x] No test was deleted, skipped, or weakened
  Evidence: No tests exist yet; none touched.
