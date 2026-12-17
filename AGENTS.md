# LibrePhotos

A self-hosted photo manager. Monorepo: `apps/backend` (Django + DRF, Python 3.14), `apps/frontend` (React, Vite,
Mantine), `apps/mobile` (Expo), `packages/api-client` (the zod schemas and endpoints every client uses),
`packages/local-db` (on-device SQLite), `packages/photo-editor` (the photo editor), `apps/docs` (Docusaurus), `deploy/`.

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
- 日常开发禁止启动 Browser QA 视觉浏览器子代理：日常开发、修 Bug、UI 调整与小版本迭代一律不得启动任何 Browser QA / 视觉浏览器子代理；只允许跑定向单测、i18n 门禁、typecheck、eslint 与 vite build，界面效果一律由人工实机复核，不得用自动化截图或视觉代理代替。
- 后端定向单测固定解释器与命令：一律使用固定虚拟环境 `D:\librephotos\_source\.venv-win\Scripts\python.exe`（Python 3.14），并显式带 `--settings=librephotos.settings.test_sqlite` 运行，例如 `& "D:\librephotos\_source\.venv-win\Scripts\python.exe" manage.py test api.tests.vault.test_private_door --settings=librephotos.settings.test_sqlite`（工作目录 `apps/backend`）；不得再临时寻找或切换其它解释器/settings。
- 1.9.0 个人化升级「择优吸收、以我为主」原则：吸收上游 `1.9.0` 底层修复与实用新能力（实况/视频独立修复、连拍堆叠、人物合并建议、隐藏人物、Windows 稳定性修复等）；凡与本地 `1.8.0.10` 冲突的个人定制、品牌名（Lumarcade）与大众化中文文案（如「项目」口径、静默报错、精简设置/导航、私密门、老板键、按需下载、文件名搜索等），一律以本地 `1.8.0.10` 为最高优先级，仅清理与上游逐字完全一致的纯冗余翻译键，严禁被上游默认文案或交互覆盖。
