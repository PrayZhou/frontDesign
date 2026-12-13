# Reuse decisions and compare alternatives

For a follow-up task, read the user's latest request, applicable project guidance, and the relevant sections of existing DESIGN.md and PRODUCT.md. Use design decisions within their scope. Resolve contradictions against current requirements, accessibility and brand constraints. Keep hypotheses in the current draft. A single critique or exploratory mock-up can end in chat.

## Read confirmed choices

From the host project, set the skill path once.

```bash
skill=.agents/skills/component-driven-frontend
node "$skill/scripts/design-context.mjs" --root . --route /orders --json
```

The result lists known source paths, applicable decisions and stale references. Read the source documents themselves for rationale. An exact route overrides the same project key. A missing component path or changed token makes its decision stale. Recheck its meaning in the product before reusing it. This static check cannot tell if a component API changed.

## Save only reviewed choices

When the user wants reusable project decisions, prepare a proposal with an attributable source. A minimal `decisions.json` follows.

```json
{
  "decisions": [
    {"key":"numbers","value":"Use tabular numerals in totals","source":"Approved invoice review","confirmed":true},
    {"key":"density","value":"compact","route":"/orders","source":"Orders review","confirmed":true}
  ]
}
```

```bash
node "$skill/scripts/design-context.mjs" --root . --propose decisions.json --json
node "$skill/scripts/design-context.mjs" --root . --propose decisions.json --apply
```

Preview first. Use `--apply` only for an authorized update. It writes `.frontdesign/context.json` and leaves the host's design documents alone. A source of `inferred` or a missing confirmation is excluded. To change an approved key, review the conflict and supply its current value as `previous`. Carry any token, theme and component references forward when they still apply. Use a CSS token such as `"token":"--gap"` with its resolved value and optional `"theme":"dark"`. A `component` is a discovered project-relative path. Omit both for narrative choices. Store no credentials or unrelated conversation.

For a second page, identify one retained rule, any intentional exception and the source of each. The visual QA checklist includes decisions and stale references with `--root` and the relevant route.

## Compare matched frames

Use two compositions for an open brief or a single localized before/after for a bounded revision. Keep content, state, scale and viewport fixed. Change the reading order, affordance or moment of feedback that matters. State what each candidate gives up. Use the original material whenever possible.

```json
{
  "title": "Morning handover",
  "material": "Four accounts at 09:30 UTC, sorted by priority",
  "a": {"name":"Queue first","tradeoff":"Easier to compare owners, reason appears later"},
  "b": {"name":"Recommendation first","tradeoff":"Reason appears first, peers move lower"},
  "pairs": [
    {"a":"a-desktop.png","b":"b-desktop.png"},
    {"a":"a-phone.png","b":"b-phone.png"}
  ]
}
```

```bash
node "$skill/scripts/compare-designs.mjs" --file comparison.json --out review.html
```

Paths are relative to the JSON. Use local RGB or RGBA PNGs, one pair per size. The self-contained Chinese review page embeds both images, checks equal dimensions and allows switching sides and sizes. Check that the underlying content actually matches. A visual preference does not establish a measurable speed improvement. Save an accepted direction with its tradeoff and scope only if persistence is wanted.

## Check for repeated design choices

When previous work is available and relevant, compare the two openings at the same width with the logos hidden. Look at the dominant object, order of evidence, control shapes and motion trigger. If two unrelated products share all four, try one alternative driven by the new material. Keep intentional brand consistency across pages of the same product. Record which observation justified the change or retaining the original.
