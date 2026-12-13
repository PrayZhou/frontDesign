# Verify an actual interaction

Use existing host tests for product-specific assertions. For a reproducible local task with a visible outcome, the focused emitter can exercise each page independently. It needs the host's Playwright Test installation, an isolated local baseURL with deterministic data and permission to exercise the named actions. Never use production services or real transactions. Keep test screenshots and reports local unless sharing is authorized.

## Define the task

Save the following manifest as `scenarios.json`. Adapt the route and accessible names to your local test page. Add a separate scenario for each distinct task, such as retrying a failed request.

```json
{
  "version": 1,
  "scenarios": [{
    "id": "open-account",
    "route": "/inbox",
    "viewports": ["1440x900","390x844","320x800"],
    "action": {"role":"button","name":"Open Northwind Logistics","key":"Enter"},
    "expect": {"role":"dialog","name":"Northwind Logistics"},
    "afterEscape": "focus-returns-to-trigger"
  }]
}
```

IDs must be unique file-safe names. A width alone uses height 800. Use a concrete route, including fixture query parameters if the host supports them. Use optional `regions` such as `[{"id":"results","allowHorizontalScroll":true}]` for page-specific `data-qa-region` wrappers. The whole page must still fit. An optional `fixture` references a named entry in `fixtures` containing setup `steps` in action format and/or a `ready` role and name checked after setup. Use local fixtures for empty, error, loading and retry states. A stable dataset makes a changed order or wrong detail object observable.

The target must be an exact accessible button or link. Use `click`, `Enter` or `Space`. Keyboard actions reach the control with Tab. An outcome must be absent or hidden before activation and visible afterwards. Use `afterEscape` only for a dismissible outcome. Check persistent controls, edits, actual downloads or backend effects in dedicated host tests.

## Execute from the host root

```bash
skill=.agents/skills/component-driven-frontend
export FRONTDESIGN_RUN_ID="$(node -p 'require("node:crypto").randomUUID()')"
node "$skill/scripts/visual-qa-plan.mjs" --file plan.json --root . --scenarios scenarios.json --out interaction.md
node "$skill/scripts/visual-qa-plan.mjs" --file plan.json --scenarios scenarios.json --emit playwright --out interaction.spec.mjs
./node_modules/.bin/playwright test interaction.spec.mjs --retries=0
node "$skill/scripts/verify.mjs" --root . --plan plan.json --scenarios scenarios.json --require interaction --json
```

Use a fresh run ID per build and browser project. Set `FRONTDESIGN_BUILD_ID` in both steps to bind the result to your build. It defaults to `GITHUB_SHA` when available. Preserve the runner exit status. Configure Playwright to discover the generated file and run it in a single project. It checks a local file or loopback target. The host is responsible for isolating service calls. For a standalone brief pass `--skip plan` to the verifier. For CI steps that use different shells, pass the original run ID with `--run-id` to verification.

This focused spec replaces the generic skeleton for that output file. Use a separate file for general structural checks and capture baselines. The interaction runner writes per-case JSON under `.frontdesign/runs/<id>/` and a screenshot of each visible outcome before Escape. Verification checks the run identifier, plan and scenario fingerprint, actual viewport, result, expected focus restoration and PNG checksum. Repeated execution of a case with the same ID invalidates that case. A plan fingerprint alone cannot detect an application rebuild. Missing, mismatched or corrupted required evidence fails. Report the number of passed, missing and failed cases and any behavior still untested.

When a task fails, reproduce it with the same data and viewport and revise the smallest responsible element. Recheck after the change. If two attempts reveal no new evidence, diagnose the fixture or implementation before proceeding. Preserve outstanding failures and their impact. Never weaken a threshold to obtain a pass.
