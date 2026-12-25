# Independent tag analysis

Current wiring: shared single-asset AI panel → independent-tags prepare/confirm/read → owner-bound controller → Active Library Host. Prepare reads context only. Confirm persists one waiting-execution request; no Provider call, preview decoding or network. C03 adds separately reviewed tags-only execution; C04 adds explicit confirmation and rejection below.

Schema v9 adds immutable request headers/items, monotonic per-content request generation and exact profiles. Creation remains v1. Confirming an upgrade discloses a verified database backup and old-reader incompatibility. The Host closes ordinary admission, drains in-flight work, retains its real lease and serializes close. One source transaction applies historical DDL (including organization seed), v9 DDL and the intent. A current-scope duplicate returns the original effect; a different payload conflicts. Same-generation reopen creates a new session, invalidating old writes.

Backup qualification is limited to the checked Darwin APFS profile or Windows local NTFS/x64 with the pinned native Runtime, exact SQLite 3.53.1 source/native identity and initial image at most 1 MiB. Other builds/volumes refuse this upgrade while ordinary supported operations remain available. Growth is capped at 4 MiB by native max_page_count, with cache spill disabled and both settings verified on restoration. A restoration failure or lost lease seals the Host. Space policy includes backup, conservative journal bound and 64 MiB reserve; large libraries may be refused.

Database-only backups reside in private schema-backups operation directories. Verified hashes/status are distinct from failed/unverified partials. There is no automatic restore, deletion, downgrade or real-library migration. Restoring a backup could lose subsequent writes and needs separate approval.

Host intent/batch persistence, execution enablement and rejection-upgrade writes
now share the [Host-private schema maintenance Module](../library-lifecycle/README.md#host-private-schema-maintenance).
Fixed intent entry points retain current-session replay, transaction/hook order,
error classification and committed-but-unacknowledged effects. Public contracts
are unchanged. `test-host-schema-maintenance` adds isolated protocol evidence;
its synthetic Adapter does not certify production qualification. Formal Windows
Adapter evidence is separately recorded in the current handoff below.

Validation: node scripts/run-electron-node-test.mjs scripts/independent-tag-intent.integration.test.ts. Formal generated-data Electron test: build with the installed electron-vite, then node scripts/independent-tag-intent-electron.e2e.test.mjs. It creates an isolated profile and library, clears inherited DAM test flags, verifies Main/card permissions and process restart, and runs no model. Continuous-run evidence: .ai-run/independent-tags-20260927/evidence/C02B. Tests use Electron's existing SQLite ABI; never rebuild dependencies for shell Node.

## C03 — accepted for limited local development Main

The formal single-asset panel now separately reviews execution. Its additive tag-execution bridge reaches a Main controller, the shared VisualAdmission, the single-call Provider and claim-fenced Host commits. New recipe returns only a complete JSON tags object (0–8 nonempty labels, max80 UTF16 each); only explicit truncation gets one512→1024 retry within one deadline. No automatic provider fallback or model start.

Explicit first run upgrades reviewed v9 intent storage to v10 after the existing verified backup protocol. Five tables store attempts, immutable tag evidence, current pointers, immutable receipts and Outbox. Main tokens are never persisted. Historical combined results remain intact, while both producers use the same tag generation/current rules; a late combined result may be historical-only and cannot take current back, even when the newer request failed. Read projections keep tagAnalysis separate from the old visual bundle; null forbids fallback to historical tags. Existing confirmed tags, edited caption/OCR and notebook/organization/workset/download data remain separate.

All preparation/request paths share one Main admission instance. PNG/JPEG/WebP, uchar8bit/single-page,32MiB source,50M pixels,1024 JPEG85,4MiB encoded cap; request slots2/tags1/preprocessing1, receipts4, frozen total64MiB, total material budget768MiB. The response reservation now includes512000×(4 raw copies+128 parsed-object expansion)=67,584,000 bytes per request; an adversarial420004-byte array produced roughly9.4MiB of owned JS objects in calibration. This is conservative accounting plus measured codec allowance, not an OS RSS or external GPU limit. Codec platform and Sharp/Vips version qualification occurs before transformation; owned child processes must exit before their reservation is returned.

Review cancellation/owner revocation releases material immediately, including a prepare still awaiting session lookup. TTL is reflected by the actual material deadline. Authority changes serialize the entire before/operation/after cycle; lifecycle and cutover hold independent barriers. Existing work-window/download drain happens before the Host closes ordinary business admission. During suspension, only fixed attempt-finish records and session inspection use the private coordination exception; closed connections accept neither.

Validation evidence lives under .ai-run/independent-tags-20260927/evidence/C03. SQLite tests use the repository Electron Node launcher. The non-SQLite admission suite uses the normal Node launcher; standalone Electron RUN_AS_NODE sometimes hangs in a native event-loop wait after assertions, and that finding remains unresolved. Formal Electron Main separately exercised the real codec at50M pixels,64MiB frozen-budget pressure, shared Main/card requests, cancellation and full process restart/exit. Its diagnostic test entry imports the unmodified compiled composition; it does not validate an installed package or the OCR executable path. No real library/model/Windows run has been performed. C03 was independently accepted against its frozen 49-file snapshot. C04–C07-S require their own acceptance.

## C04 — user choices (independently accepted)

The source-bound tag-decision prepare/confirm/discard/undo bridge uses TagDecisionControls in the inspector. Undo checks the owner, current source, session and the specific change before restoring a suggestion. Reviews hold no image bytes, expire after five minutes, and bind owner, actual Host session and canonical evidence. Confirmation creates an ordinary manual/confirmed relation, preserving existing NFKC-equivalent labels and their metadata. It requires no new schema. In profile10+, the old sessionless combined confirmation entry is refused; use current tag choices. Pre-v10 callers remain supported.

First explicit rejection reviews a stop/drain of both visual controllers, verified backup and v11 upgrade. One immutable rejection table keys the asset content revision, preview generation, recipe family, source normalization, decision normalization and normalized label. Same-family reruns (including model changes) retain suppression; a different family or content does not. Legacy evidence-specific rejections are not broadened. Rejection never deletes manual relations, original files or inference history. Confirmation and suppression are independent facts. observedTagCount distinguishes an actual empty result from filtered suggestions.

Correction uses the same review and v11 maintenance path. It binds the replacement to a pending suggestion, suppresses the original in its source family and adds an independent manual relation in one transaction. A stale confirmation cannot reinstate a rejected suggestion. A later inference from a different family still carries its own evidence. See [the two-client check](../../../.codex/skills/verify-dam/features/organization.md).

The bulk canonical projection feeds search, AI folders and all windows. Scoped notifications refresh current suggestions and the selected asset's manual relation cache. Async UI operations use monotonically changing tokens, so A→B→A cannot consume an old receipt or unlock a newer request. Ordinary decisions use short transactions; only the first schema upgrade suspends inference. Postcommit acknowledgement failure and pragma restoration failure remain distinct outcomes; restoration failure quarantines the Host.

Checks: tag-decision.integration.test.ts (real temporary Host), tag-decision-ui.integration.test.mjs (isolated shared React component), tag-decision-electron.e2e.test.mjs (compiled formal composition, generated data and owned loopback). Evidence under .ai-run/independent-tags-20260927/evidence/C04. No real user library, model, Windows or installed-package acceptance.

## C05 — bounded batches and explicit reruns (independently accepted)

TagBatchPanel shares the formal Main/card visual surface. It reviews1–8 frozen asset/source identities, names, backend origin/model and full settings fingerprint. Preparation reads metadata only; controlled previews are materialized sequentially after confirmation under the existing admission budget. One batch runs at a time, with at most4 metadata reviews and50 retained in-memory jobs. Progress identifies each asset, projects the actual active child state, and keeps effective current tags separate.

The existing v9 header/items schema needs no new DDL. One Host transaction saves all items; canonical ordering makes scope reordering idempotent. Single-item payload hashes remain byte-compatible. Normal execution reuses the matching scope/configuration's latest request by generation; explicit force creates a new request generation, but replaying the same force requestId does not. Scope changes need a new review. Successful items read existing results; failed items can continue under a new explicit review, while remote-unknown remains protected.

The batch controller uses internal execution waitIdle/settle seams. waitIdle grants no exclusive right: if another caller wins the slot, the review is discarded and the batch waits again without reporting an asset failure. settle includes actual resource release. One item failure does not roll back other success; cancellation skips unstarted items and waits for the active physical work, preserving commits that linearized first. Owner revocation, first-rejection schema maintenance and authority/quit shutdown cancel the batch before jointly draining its child controllers. No batch-to-child drain cycle.

Evidence: scripts/tag-batch.integration.test.ts and scripts/tag-batch-electron.e2e.test.mjs. C04 and C05 were independently signed against their frozen source snapshots. C06 adds explicit recovery as described below; no automatic inference runs after restart.

## C06 — explicit recovery (independently accepted)

After exact-schema/read-only sidecar checks and a new real lease, open reconciles orphan running attempts in one transaction before ready: NOT_SENT becomes paused; a persisted send intent becomes outcome-unknown. No old token/lease/session becomes valid. A running attempt with a committed receipt is treated as inconsistent and refuses opening. Hot journal or damaged database remains recovery-required; this feature does not delete sidecars or repair database bytes.

Current-session receipt reads are independent of provider availability or old compute claims. Historical effects remain readable, while isCurrent uses the complete canonical source check. Recovery list/prepare/receipt fence their return against owner, lifecycle epoch and Host session, including an owner revoked while awaiting notification. Main lists at most20 related batches; a card can list/prepare only batches wholly contained in its current single asset.

A fresh review freezes current service/authentication conditions against the stored destination/model/content binding. It reuses the original request, reads succeeded items and skips unknown/superseded items; only still-current unfinished items can obtain new attempts. Known successful receipts stay accessible when the backend is disabled. Notifications replay pending Outbox events without inference or new effects, coalesce within a session and stop after1000 events per flush with a truthful pending flag. Delivery failure leaves unacknowledged rows. Reopen notification starts after the Host business barrier is released.

During shutdown suspension, the private finish path records paused for not-sent and unknown for sent work, then revokes the in-memory claim. Quiescing/closed connections allow no new reads or effects. Tests include owned child-process SIGKILL at seven real persistence/response cuts, including an actual nonzero-header hot journal, normal formal Electron restart, explicit resume and disabled-backend receipt reads. Synthetic event paging is separately identified as a controller test, not proof of1001 real commits. No real user library/model, Windows or package validation.

## 2026-09-28 targeted hardening (F01/F02)

The single-execution controller now uses one retention function for saved-result reuse and normal completion, failure or cancellation. It keeps the latest100 terminal in-memory handles and never evicts queued/running work. It does not delete durable receipts, evidence or current pointers, and reuse still performs no inference or business write.

IndependentTagIntentPanel binds asynchronous refreshes/actions to a monotonic component lifecycle epoch in addition to identity. A→B→A cannot admit the first A response or release the second A busy state. A successful execution review arriving after switch/unmount is explicitly discarded rather than left until TTL; it is never automatically run. Main Inspector's stable selected-asset key with changing single bulk selection makes this reuse reachable; native-card token remounts are a separate path. Production-component delayed-bridge tests and the formal Main/Preload/Renderer selection path provide distinct evidence.

The original continuous batch remains completed history. New hardening handoffs give FINAL-HANDOFF.json precedence over archived ACTIVE contracts, with nextBatchAuthorized=false. Neither handoff deploys a coding supervisor or authorizes real models/user libraries.

## WC01 backup settlement (2026-10-04)

The private maintenance result retains resources through asynchronous finish(committed). All six intents wait before ordinary admission or queued close resumes. Commit is recorded before restoration/ACK hooks; settlement failure quarantines authority. The [2026-10-04 tracer](../../../docs/handoff/WINDOWS-BACKUP-LIFECYCLE-20261004.md) preceded the limited formal Windows Adapter delivered on 2026-10-05.

## Current evidence and history

The limited formal Windows Adapter preserves full old-schema backups, user state, cancellation and current-scope idempotence through the existing Host. Source VFS handle binding, reserved journal handoff, fixed Job limits and known-close accounting precede DDL/settlement. Missing or mismatched qualifications still refuse; UNKNOWN remains charged and restore stays disabled. [Current handoff](../../../docs/handoff/WC01-CLOSE-12-20261005.md) records precise coverage; B2/86-method migration is not adopted.

The previous README, including dated implementation checkpoints and module capabilities, is preserved as an [exact-byte historical snapshot](../../../docs/history/module-snapshots/independent-tags-20261005-before-wc01-close-12.md) (19342 bytes, SHA256 c55e02a27833caf0ba3dc44480119febb3aa655e7d5439943ffba396252afc5c). Relative references inside that snapshot use the original module directory as their base. The snapshot is traceable context, not a current capability or execution claim; the active Interface, production constraints and relevant ADRs remain authoritative.
