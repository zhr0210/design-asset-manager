# Shared契约、Client与纯投影：局部接口约束

这些条款来自src/shared/README.md迁移前Rules段；全部原字句在[基线](../../checkpoints/documentation-rebuild-20261015/README.md)可追溯。现行入口从[local-host](../local-host.md)核对。条款限定具体拥有者/接口，不要求所有任务通读，也不冻结内部实现手段。

## 当前拥有者的局部保证

<a id="rule-001"></a>

- Keep shared types runtime-free.

<a id="rule-002"></a>

- Do not change exported contract names without updating every caller.

<a id="rule-007"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-010"></a>

- Explicit model-load probes may promote only the workflow/runtime lane they actually verified. Probe responses must be path-free, time-bounded evidence and must not imply that adjacent OCR or embedding routes passed.

<a id="rule-011"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-012"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-013"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-015"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-016"></a>

- Runtime execution probes prove only that a runtime/device can execute fixed synthetic work; they must remain separate from real-model load or inference evidence.

<a id="rule-019"></a>

- Filesystem presence, a legacy downloaded flag or Worker `ready_to_load` state projects only unverified local evidence. Only explicit `loaded_real` or equivalent bounded runtime evidence may promote the current execution state; neither proves a verified install transaction.

<a id="rule-020"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-022"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-023"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-024"></a>

- 旧 AI Client 通道已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-025"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-029"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-030"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-031"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-032"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-033"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-037"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-043"></a>

- Asset Tagging Workflow pipeline defaults, category/model options, scan-state display, model selection toggles, task submission projection, confirmed tag chips, suggestion review items, pending suggestion projection, and tag type/color options belong in shared workflow planners, not renderer panels.

<a id="rule-044"></a>

- Asset tag chip source, status, confidence, visibility, and pending opacity display should use shared projection rather than local chip-level status checks.

<a id="rule-045"></a>

- Tag Manager list filtering, sorting, category labels, parent labels, alias display, and usage-count tone should use shared projection rather than route-local table rules.

<a id="rule-046"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-047"></a>

- Tag picker search, grouping, suggestion labels, usage badges, and merge-option labels should use shared projection rather than tag-component-local matching rules.

<a id="rule-048"></a>

- Library tag sidebar groups, shortcut filter states, and active query chip labels should use shared projection rather than library-component-local query parsing.

<a id="rule-049"></a>

- Asset card/detail/original-viewer/caption metadata labels, tag preview overflow, file-size labels, image spec labels, zoom labels, caption source labels, and dashboard recent-asset summaries should use shared projection rather than renderer-local formatting.

<a id="rule-050"></a>

- Asset Workspace lexical matching, hard source constraint, stable ordering, lexical-only capability state, bounded Search Match Explanation, and mixed pending-tag disclosure should use `asset-discovery.workflow.ts`; renderer routes must not reimplement rank or expose an internal numeric score.

<a id="rule-051"></a>

- Visual Analysis Snapshot mappers should hide palette payload version drift, image/theme display summaries, OCR/text-box/readability summaries, text-color panel state rules, swatch role/copy/tooltip formatting, and panel metadata labels from renderer panels.

<a id="rule-052"></a>

- Visual Analysis Snapshot text-color skip reason copy should stay table-driven inside the shared workflow so renderer panels and persisted payload variants do not branch on skip codes.

<a id="rule-053"></a>

- Persisted Visual Analysis palette inputs may retain unknown extension fields for backward compatibility, but snapshot workflow code must narrow them from `unknown` and expose typed renderer-ready output instead of propagating `any`.

<a id="rule-054"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-055"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-057"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-058"></a>

- Text-box provider execution planning should use descriptor metadata in `text-box-provider.workflow.ts` so product provider, execution provider, unavailable skip reason, availability reader, and mock marker policy stay shared.

<a id="rule-059"></a>

- Electron BrowserWindow defaults and the renderer desktop shell minimum viewport should use `DESKTOP_VIEWPORT_POLICY` rather than main/renderer-local hard-coded window sizes.

<a id="rule-060"></a>

- App route path, menu placement, Asset Workspace home route and topbar-visibility policy should use `app-navigation.workflow.ts` rather than renderer-local route tables.

<a id="rule-061"></a>

- Electron app lifecycle policy should use `electron-app-lifecycle.workflow.ts` so Windows AppUserModelId and macOS quit-on-close behavior stay in one shared policy.

## 保留模块/特定Seam的约束

以下名称对应保留接口、诊断/投影、隔离签名目录或旧运行lane。约束在修改该Seam时适用，**不代表其生产通道已注册、页面仍挂载，也不限制其他正式managed入口**。历史文件名以实际消费者为准。

<a id="rule-003"></a>

- Model Library Workspace IPC is limited to the exact `summarize` and
  `configure-storage` intent channels. Requests contain no path, default path,
  locator, bookmark, full Storage Identity or caller-supplied verified flags.

<a id="rule-004"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-005"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-006"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-008"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-009"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-014"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-017"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-018"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-021"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-027"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-028"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-034"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-035"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-036"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-038"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-039"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-040"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-041"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-042"></a>

- 对应代码已按 [ADR 0501](../../adr/0501-remove-retired-runtime-code.md) 删除。

<a id="rule-056"></a>

- Product text-box provider normalization should use `text-box-provider.workflow.ts` so main-process settings loading/saving and AI Console state treat legacy `mock` as `none` through one shared rule.

## 已被当前入口替代的来源规则

以下仅作来源，不要求恢复旧执行器/轮询或旧preload别名；当前Client、DESIGN和交互规格拥有相应现行契约。

<a id="rule-026"></a>

- Download queue status labels, row metadata, file-size labels, progress labels, progress tones, search-result action labels, active counts, and shell/menu download indicators should use shared projection rather than route-local status checks.
