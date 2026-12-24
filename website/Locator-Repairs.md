# Locator repairs

When a test fails because an element was renamed, the server can propose an updated locator as a patch. Nothing is changed in your repository: a signed-in user reviews the proposal, and only approved patches can be exported.

It uses rules, not an LLM.

## Reviewing a fix

1. Open a failing test and choose **Suggest a fix**. The button appears when the test's latest run failed and your account can edit tests.
2. Compare the old and new locator, the evidence and the code change. The page links to both the failed and the passing run.
3. **Approve** or **Reject**, with an optional note. Decisions are final.
4. Download the patch of an approved fix and run the test before merging.

**Fixes** in the navigation lists every suggestion by review status and project. If nothing can be suggested, a message explains why.

## What you need

- A trace on the **failed** attempt, and a trace on an **earlier passing** run of the same test. Playwright's `trace: 'on'` records both. `retain-on-failure` and `on-first-retry` do not keep traces for passing runs, so there is nothing to compare against.
- When a test is retried, the first failed attempt is analyzed, so that is the attempt that needs the trace.

## How a repair is found

1. The failing locator is looked up in the DOM snapshot of the failing action. If it still matches something, the problem is not the locator and no repair is offered.
2. The element it used to find is identified in up to three earlier passing reports.
3. Elements in the failure snapshot are compared with it by test id, id, accessible name, attributes, role and position.
4. A repair is proposed only if one element clearly stands out and has a unique locator.

`confidence` reflects how much of the original element's identity survived. An element whose text **and** test id both changed is reported as `low`.

## API

| Endpoint | Access | Purpose |
|----------|--------|---------|
| `POST /api/test/:testId/locator-repairs` | `content:tests` | Analyze a failed run. Body: `{ "reportId": "..." }` |
| `GET /api/locator-repairs` | `view` | List repairs. Filters: `project`, `status`, `limit`, `offset` |
| `GET /api/locator-repairs/:id` | `view` | Evidence, limitations and the proposed patch |
| `POST /api/locator-repairs/:id/decision` | `content:tests`, no API keys | Body: `{ "decision": "approved" \| "rejected", "note": "..." }` |
| `GET /api/locator-repairs/:id/patch` | `view` | Download an approved patch (`409` until approved) |

Decisions are final. When no repair is found, the response has `data: null` with a `reason` and `detail`.

Paths in the patch are relative to Playwright's root directory. If your tests live in `tests/`:

```sh
git apply --directory=tests locator-repair.patch
```

Run the test before merging. A renamed element can also be a product regression.

## Limitations

- Supported: single `getByRole`, `getByTestId`, `getByText`, `getByLabel`, `getByPlaceholder`, `getByAltText`, `getByTitle`, `locator('#id')` and `locator('[data-testid="..."]')` calls with plain strings. Chained locators, regular expressions, other CSS and custom test id attributes are not.
- Elements inside iframes are not analyzed.
- Accessible names are approximated; `aria-labelledby` is not resolved.
- Without a patch (for example when the locator is stored in a variable), the proposed locator is still returned.
- If authentication is off, anyone who can reach the server can approve a repair.
