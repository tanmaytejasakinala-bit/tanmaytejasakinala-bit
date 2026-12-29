# Case study: AdaptEd project triage

Observed on 2026-12-29 against the public repository [adapted-ai-tutor](https://github.com/tanmaytejasakinala-bit/adapted-ai-tutor). The toolkit's pure audit and triage functions processed actual GitHub repository tree and issue/PR data retrieved through an authorized GitHub connection. This was a maintainer-side validation, not independent adoption or an end-to-end live CLI network test.

## Observations and actions

- One open issue ([#4](https://github.com/tanmaytejasakinala-bit/adapted-ai-tutor/issues/4)), no open PRs at observation time.
- The issue had no labels or assignee. A maintainer added existing `help wanted` and `accessibility` labels because the issue explicitly requests volunteer feedback including keyboard navigation. No assignee was invented or automatically assigned; independent feedback is still outstanding.
- Repository audit found README, contribution and security guides, CI, tests and an issue template. License, PR template and changelog were not found in the public tree. A license should not be added without confirmed rights; public visibility alone is not permission to reuse.

## Reproduce on a current checkout

```sh
node bin/maintainer-toolkit.mjs audit /path/to/adapted-ai-tutor
node bin/maintainer-toolkit.mjs triage --repo tanmaytejasakinala-bit/adapted-ai-tutor
```

Output may differ as maintainers act. Use findings as prompts for human judgment. Do not equate a clean checklist or unassigned issue count with project adoption or quality.
