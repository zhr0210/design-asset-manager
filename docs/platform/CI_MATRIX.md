# Windows / macOS CI Matrix

Source handoff retains `build/release-branding.example.json` and
`build/release-signing-environment.example.json` as unapproved templates.
Actual approved branding uses `build/release-branding.json`; the example's
placeholders must fail the approval gate. Keeping these files in Git does not
provide signing credentials, configure reviewers or authorize publication.
The current product task need not repeat release template filenames.

Phase 8A adds a GitHub Actions workflow for cross-platform governance checks.

## 文档与导航检查

现有跨平台workflow通过setup-python@v6明确选择Python 3.12，再在构建前运行`python scripts/check-documentation.py`、`python scripts/documentation-governance.test.py`和`python scripts/check-adr-router.py`，验证当前权威链接/锚点、子系统/路由关系、候选归属及条款保全检查的行为。普通CI不依赖本地ZIP，不执行一次性迁移审计，也不代替语义审查或真实UI/模型资格。

文档同步应对明确候选使用`check-docs-sync.py --paths-file ...`或`--base ...`；无范围输出NOT ASSESSED，不用整个工作树的无关WIP求绿。

## Workflow

- Workflow: `.github/workflows/cross-platform-governance.yml`
- Platforms: `windows-2022`, `macos-latest`
- Node: `20`
- Windows compiles its backup bundle from source with the hosted C++ compiler,
  SDK and pinned node-gyp 11.5.0 build headers before `npm run build`. The builder
  records actual compiler/header/artifact hashes and reseals the target bundle;
  absent or invalid inputs fail the build. No local Windows binary is required
  in Git. This preparation downloads compiler headers, not model or AI runtime
  packages. macOS uses its own Electron native dependencies and build identity.
- Entry points:
  - `npm run typecheck`
  - `npm run build`
  - `npm run ci:governance`
  - `npm run test-windows-codec-qualification` (Windows only): converts generated
    images with the real worker and the real process-memory query

## CI-Safe Policy

The workflow is validation-only. It must not download models, install CUDA, install runtime packages, start a real AI Worker, call a real external inference endpoint, publish releases, sign packages, notarize packages, migrate paths, or modify user data.

The one Python install allowed is `ai-service/requirements-test.txt`: exact
versions of the small libraries that `npm run test-model-acquisition-local-only`
imports, from prebuilt wheels only. Model stacks such as torch, transformers and
ONNX stay out because those tests stub them. `test-ci-governance` rejects any
other pip command, unpinned entries and those stacks, and `test-ci-hygiene` exempts
only the exact command listed in `.codeindex/ci-artifact-denylist.json`. `PY_PYTHON3` makes `py -3`
on Windows use the same Python that received the packages.

The workflow sets these guardrail environment variables:

- `DAM_CI_SAFE=true`
- `DAM_DISABLE_MODEL_DOWNLOADS=true`
- `DAM_DISABLE_RUNTIME_DOWNLOADS=true`
- `DAM_DISABLE_REAL_AI_WORKER=true`
- `DAM_DISABLE_EXTERNAL_INFERENCE=true`

These variables document CI intent and give future runtime/downloader code stable names to honor.

## Test Groups

`npm run ci:test-governance` runs platform, doctor, settings compatibility,
migration preview, path governance, desktop workflow, and managed-copy source
retention checks.

Agent context checks also validate the local development problem/lesson records.
The router test consumes `development-feedback.test.mjs`: related-only selection,
cross-module deduplication, next-read updates, resolved-item exclusion and explicit
failure on invalid records. `npm run test-development-feedback` runs this focused
subset directly. These checks read development documents and temporary fixtures;
they do not start an AI Worker, download models or contact an inference service.

The CI-safe switches above apply to this hosted workflow. Formal user-path AI
acceptance allows an existing real Worker and an already selected external
inference service within the approved data/cost scope, using existing models only
without downloading or filling in weights. It is recorded separately and does
not inherit a pass from this CI. See [real acceptance](../agents/ui-ux-acceptance.md).

`npm run ci:test-runtime-safety` runs bootstrap, runtime profile/package, and mock/safe AI runtime checks.

`npm run test-release-platform-targets` keeps release platform differences in
one target registry so CI, signed-candidate preflight, environment manifests,
branding evidence, and dispatch status do not drift into separate Windows and
macOS branches.

`npm run test-release-target-selection` keeps release evidence writer target
parsing and default bundle requirements on the shared target registry without
changing existing CLI flags or triggering release actions.

`npm run test-release-script-targets` applies the same guardrail to direct
workflow `.mjs` scripts for checksums, update metadata, trust evidence, and
branding evidence.

`npm run test-release-trust-evidence-checks` keeps release trust evidence
check ids and readiness bindings shared between the trust verifier and
readiness writer while leaving Windows Authenticode and macOS notarization/
Gatekeeper differences as explicit platform data.

`npm run doctor:ci` runs the doctor in JSON mode and fails only when at least one check reports `error`. A warning-only doctor report is acceptable in CI because Python, the default AI Worker health endpoint, or permission probes may be unavailable in a hosted runner.

The Python Doctor check resolves an ordered launcher adapter per host. Windows
prefers `py`; macOS and other hosts prefer `python3`. Fallback launcher and pip
checks share a bounded fraction of the outer Doctor timeout so a hanging
launcher alias cannot consume the entire check budget.

`npm run ci:hygiene` checks that CI did not leave denied artifacts in the project root and that workflow commands stay validation-only.

`npm run test-node-host-platform-defaults` keeps npm command names, PATH
executable extensions, and isolated Python unittest launcher candidates in one
Node CLI host registry. Package Smoke, local platform verification, and the
Python test runner consume the same defaults while retaining their own
platform-specific actions. Python QA helpers that need the npm command read
the same registry through its JSON CLI instead of carrying a second
Windows/macOS command table.

`npm run ci:prepare-native-deps` prepares the target Electron ABI through
electron-builder, as does `npm ci` postinstall. SQLite governance checks use
the repository Electron Node launcher. Rebuilding this shared dependency for
shell Node would invalidate those tests and the compiled native bundle pins;
it is not part of the CI recipe.

Windows jobs are pinned to `windows-2022` while `node-gyp` 10 is unable to
recognize the Visual Studio 2026 installation on the current
`windows-latest` image. This is a CI toolchain constraint, not an application
support boundary. Workflows use `checkout@v6` and `setup-node@v6` so the action
runtime is Node 24 while the tested application runtime remains Node 20.

`npm run verify:platform` runs the local common verifier: `ci:governance`, `typecheck`, and `build`.

`npm run verify:platform:win` and `npm run verify:platform:mac` wrap the same common verifier for platform-specific local use. `npm run verify:platform:clean` first removes only known `dist-temp` scratch subdirectories.

`pack:win`, `pack:mac`, `dist:win`, and `dist:mac` are packaging entry points for manual use. The governance workflow does not run them.
They share `scripts/run-electron-builder.mjs`, which uses the Electron
distribution installed by `npm ci` and derives its version at runtime.
`npm run test-electron-builder-runner-options` keeps the runner's platform
flags, mode/signing choices, and platform signing environment requirements in
one shared helper without changing the public `pack:*` or `dist:*` commands.

`.github/workflows/macos-package-artifact.yml` is a manual workflow for packaging unsigned macOS DMG artifacts on a GitHub-hosted macOS runner. It uploads the `.dmg` and `.blockmap` files as GitHub Actions artifact downloads and keeps release publishing, signing, and notarization disabled.

`.github/workflows/release-packaging-dry-run.yml` builds unsigned NSIS/DMG
candidates for x64 and arm64, writes architecture-scoped SHA-256 manifests,
runs static Package Smoke, and retains candidate artifacts for 14 days. It
does not sign, notarize, publish, or read release secrets.

`.github/workflows/release-signed-candidate.yml` is manual and requires both
an explicit `signing_approved` input and approval for the selected platform
signing environment. It can build a signed candidate, produce Release Update
Metadata, structured trust evidence, readiness summary, and external gate
status, then retain the result for review. It has read-only repository
permissions and does not publish.

Before dispatching a signed candidate, reviewers can create a sanitized
`release-signing-environment-evidence.json` record and run
`write-release-signing-environment-status.mjs` to check that both release
signing environments have reviewer approval and the expected secret names. The
verifier reads names only, never secret values, and does not query or mutate
GitHub settings. `build/release-signing-environment.example.json` provides the
safe starting shape and defaults to `reviewersConfigured: false`, so it cannot
pass as ready evidence without an explicit human update.

Reviewers can then run `write-release-signed-candidate-dispatch-status.mjs`
for the selected platform and architecture. It combines the ref gate,
`signing_approved` intent, sanitized signing environment status, and generated
branding evidence into a path-free pre-dispatch result. It is still
display-only and does not trigger the signed workflow.

Release readiness can consume a structured `release-publish-approval.json`
record for the final publish gate, but this remains evidence only. No current
workflow publishes a release or requests write permissions.

After signed candidate artifacts are collected, reviewers can run
`write-release-evidence-bundle-status.mjs` against the retained
`release-external-gate-status-*.json` files to verify that the required
Windows/macOS platform and architecture set reaches `distribution_ready` or
`publish_ready`. This post-run verifier reads generated JSON evidence only and
does not read release secrets, candidate binaries, signing assets, or GitHub
settings.

`npm run test-ci-governance` verifies that the workflow and npm scripts keep these boundaries intact.

文档检查的解释器选择遵循[setup-python官方说明](https://github.com/actions/setup-python)：显式选版本，避免依赖各runner的默认python命令。未在本轮触发远端CI，配置检查与远端运行结果分别记录。
