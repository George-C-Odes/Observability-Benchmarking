---
description: "Next.js dashboard structure, conventions, and validation"
applyTo: "utils/nextjs-dash/**"
---

# Next.js Dashboard

- Start with `utils/nextjs-dash/package.json`, the changed component, hook, API route, or `lib` file, and its matching test under `__tests__`. Read `lib/orchestratorClient.ts` when orchestrator calls change, and `.oxlintrc.json`/`.oxfmtrc.json` only when lint or format wiring changes.
- API routes use the shared response and error helpers in `lib`.
- Extend the nearest focused component or hook test rather than starting with a broad integration test.
- Request-derived values (for example the `x-request-id` header) never go in a `console.*` format-string position; pass a literal format such as `'%s'` first, as `lib/serverLogger.ts` does.
- UI rules: `dashboard-ui.instructions.md`. Browser APIs and patterns: the `dashboard-web-guidance` skill.

## Validate

From `utils/nextjs-dash`:

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test:fast
```

Add `npm run test` or `npm run build` when shared rendering, routing, or runtime config changes.
