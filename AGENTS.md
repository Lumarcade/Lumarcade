# LibrePhotos

A self-hosted photo manager. Monorepo: `apps/backend` (Django + DRF, Python 3.14), `apps/frontend` (React, Vite,
Mantine), `apps/mobile` (Expo), `packages/api-client` (the zod schemas and endpoints every client uses),
`packages/local-db` (on-device SQLite), `apps/docs` (Docusaurus), `deploy/`.

- Before pushing, run `node scripts/check-changed.mjs`: CI is path-filtered, and it runs the checks of every area
  you changed. A failing check's message names the fix; fix the code, never add a suppression or a baseline entry.
- A change to stateful code (`verification/stateful-paths.json`) is modelled in TLA+ in the same PR: method in
  `verification/README.md`.
- Docs deploy from `dev` before a release: mark what is new with `<Since version="<next release>" />`.
- Name things after `apps/docs/docs/development/glossary.md` (Event, Thing, Tag, Keyword, Person, Face, ...).
- Keep a PR to one concern; a cross-app PR is fine when one feature needs it.
- A new convention is a lint rule, test or CI step whose message names the fix. Add a line to an `AGENTS.md`
  only for what no check can catch.
- Windows customization & targeted testing policy: follow `docs/WINDOWS_MAINTENANCE.md` (do NOT run the full 13,093-test backend suite for routine changes; run only targeted tests + `api.tests.vault.test_private_door` + `api.tests.infra.test_windows_contracts`).
- Frontend i18n gate: any frontend change MUST pass `pnpm --dir apps/frontend test -- src/locales/i18n.gate.test.ts` (zero missing `zh_Hans` keys, zero untranslated English values, zero hardcoded English JSX in customized UI modules).
