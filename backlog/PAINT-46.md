---
id: PAINT-46
title: Register the Chrome WebMCP origin trial token for brett.cloud
status: in-progress
labels: [ui, deploy]
milestone: m-8
blocked_by: [PAINT-43]
created: 2026-12-26T22:47:36Z
updated: 2026-12-27T00:55:14Z
---

WebMCP (`document.modelContext`) is a Chrome origin trial. PAINT-43 registers the agent tools wherever the browser already exposes the API, which today means a flag on the user's machine. A trial token for `https://brett.cloud` turns it on for every Chrome visitor in the trial.

Only the owner can register the origin: the registration belongs to a Google account. The token itself is public (it ships in the HTML), so it is not a secret; if the secret scanner flags it, allowlist that one line.

### After the token exists

- Add `<meta http-equiv="origin-trial" content="TOKEN">` to the `<head>` of `index.html`.
- Tokens expire and trials end. Record the expiry date in SPEC.md "Agents" so the next renewal is not a surprise, and keep PAINT-43's feature detection as the fallback.
- Forks have their own origin and no token; nothing else may depend on it.

## Acceptance criteria

- [x] Human: Sign in at https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241 and register the WebMCP trial for the web origin https://brett.cloud. Paste the token as this entry's evidence. Expected: the Origin Trials "My registrations" page lists an active WebMCP token for https://brett.cloud with an expiry date.
  Evidence: claimed fee69c1502e8: Registered by the owner for https://brett.cloud:443, feature WebMCP; expires 2027-05-25T00:00:00Z (expiry 1811203200). Public origin trial value, betterleaks:allow: Asz1VRdC1V+HYKz22tTdVOSVkK3Isrp11TL5WOC7mE+ucQmd/RwJqHPXpvbADwPETX6IAv9T7kpc+eTcvjlYfwUAAABLeyJvcmlnaW4iOiJodHRwczovL2JyZXR0LmNsb3VkOjQ0MyIsImZlYXR1cmUiOiJXZWJNQ1AiLCJleHBpcnkiOjE4MTEyMDMyMDB9
- [ ] index.html carries the token in an origin-trial meta tag, and on the deployed site in Chrome stable with no flags set, typeof document.modelContext is "object". Verify: open https://brett.cloud/paint/ in Chrome stable and evaluate typeof document.modelContext in the console.
- [x] SPEC.md "Agents" records the token's expiry date. Verify: rg -n "origin trial" SPEC.md
  Evidence: ran f33f3119a180: sh -c 'rg -n "origin trial" SPEC.md | grep 2027-05-25'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran f33f3119a180: mise exec -- task ci
- [ ] Every checked acceptance criterion has recorded verification evidence
- [x] No test was deleted, skipped, or weakened
  Evidence: ran f33f3119a180: sh -c '! git diff --name-only main...HEAD | grep -E "(\.test\.|\.spec\.|/tests?/|e2e)"'
