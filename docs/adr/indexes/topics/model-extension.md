# 模型与扩展生命周期：ADR候选目录

插件/SDK/MCP的系统关系与状态从[插件子系统（目标）](../../../subsystems/plugin-system.md)进入；该页不取代以下原决定/详细契约，也不宣称已交付。

仅列标题/性质/原文声明状态，非正文合集或已交付声明。先按具体任务挑少量决定，再读原文和链接契约。未显式状态不等于未批准；Proposed/Historical不冒充有效已确认规则。

按问题分流：模型制品/安装/库存见[模型子系统](../../../subsystems/ai-system.md#models)；插件、SDK与MCP见[扩展目标与边界](../../../product/CAPABILITY-SCOPE.md#插件sdk与mcp接入)。扩展条款先核对[0484现行修订](../../0484-extension-contracts-and-deferred-agent-development-access.md)和[0483核心范围](../../0483-ai-plus-core-product-and-extension-boundaries.md)，具体贡献面见[0154详细契约](../../../product/specs/model-extension.md#adr-0154)；下表保留来源分组，不以编号先后决定效力。其他主题见[主题目录](../topics.md)。

| 决定 | 性质 | 声明状态 |
| --- | --- | --- |
| [0151 · Optional Capabilities Use An In-App Extension Library](../../0151-optional-capabilities-use-an-in-app-extension-library.md) | Supporting | 原文未显式标状态 |
| [0152 · AI Models Use A Dedicated In-App Model Library](../../0152-ai-models-use-a-dedicated-in-app-model-library.md) | Supporting | 原文未显式标状态 |
| [0153 · Open Source Extension Ecosystem Uses Public Versioned Contracts](../../0153-open-source-extension-ecosystem-uses-public-versioned-contracts.md) | Supporting | 原文未显式标状态 |
| [0154 · Extension API V1 Exposes Scoped Contribution Surfaces](../../0154-extension-api-v1-exposes-scoped-contribution-surfaces.md) | Spec-candidate | 原文未显式标状态 |
| [0155 · Extension Permissions Use Tiered Consent and Update Reapproval](../../0155-extension-permissions-use-tiered-consent-and-update-reapproval.md) | Supporting | 原文未显式标状态 |
| [0156 · Third Party Extensions Run In Isolated Execution Cells](../../0156-third-party-extensions-run-in-isolated-execution-cells.md) | Supporting | 原文未显式标状态 |
| [0157 · Official Extension Catalog Uses Tiered Admission](../../0157-official-extension-catalog-uses-tiered-admission.md) | Supporting | 原文未显式标状态 |
| [0158 · Extension Revocation Is Risk Classified And Non Destructive](../../0158-extension-revocation-is-risk-classified-and-non-destructive.md) | Supporting | 原文未显式标状态 |
| [0159 · Extension API Has A Declared Compatibility Window](../../0159-extension-api-has-a-declared-compatibility-window.md) | Supporting | 原文未显式标状态 |
| [0160 · Extension Dependencies Resolve Public Capabilities](../../0160-extension-dependencies-resolve-public-capabilities.md) | Supporting | 原文未显式标状态 |
| [0161 · Model Library Installs Data Only Pinned Artifacts](../../0161-model-library-installs-data-only-pinned-artifacts.md) | Core | 原文未显式标状态 |
| [0162 · Model Library Groups Variants And Deduplicates Blobs](../../0162-model-library-groups-variants-and-deduplicates-blobs.md) | Supporting | 原文未显式标状态 |
| [0163 · Gated Model Access Uses A Dedicated Credential Vault](../../0163-gated-model-access-uses-a-dedicated-credential-vault.md) | Supporting | 原文未显式标状态 |
| [0164 · Model Updates Install Side By Side Before Selection](../../0164-model-updates-install-side-by-side-before-selection.md) | Supporting | 原文未显式标状态 |
| [0165 · Model Trust Revocation Separates Execution And Result Safety](../../0165-model-trust-revocation-separates-execution-and-result-safety.md) | Core | 原文未显式标状态 |
| [0166 · Local Model Import Is Explicit Verified And Managed](../../0166-local-model-import-is-explicit-verified-and-managed.md) | Supporting | 原文未显式标状态 |
| [0167 · Model Storage Roots Migrate Transactionally](../../0167-model-storage-roots-migrate-transactionally.md) | Supporting | 原文未显式标状态 |
| [0496 · 本机其他软件通过带权限的 MCP 密钥使用素材库](../../0496-local-programs-use-the-library-through-scoped-mcp-keys.md) | Core | accepted |
