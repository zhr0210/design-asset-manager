import {checkCorrection,correctOcr as persistCorrection} from '../ocr/ocr-storage'
import {applyTranscriptionSchema} from '../ocr/transcription.schema'
import {isKnownLibrarySchemaVersion,readLibraryFormat} from './library-schema-version'
import {applyVectorLibrarySchema} from './vector-library.schema'
import {applyCreativeSchema} from './creative-notes.schema'
import {checkCreativeSave,persistCreativeNote,revokedReview} from './creative-notes'
import {validateCreativeSave,type CreativeSave,type CreativeApproval} from '../../shared/contracts/creative-notes.contract'
import {applyAssetUsageSchema} from './asset-usage.schema'
import {checkUsageSave,persistAssetUsage} from './asset-usage'
import {validateUsageSave,type UsageSave} from '../../shared/contracts/asset-usage.contract'
import {applySmartFilterSchema} from './smart-filter.schema'
import {checkSmartWrite,writeSmartFilter as persistSmartFilter} from './smart-filters'
import {validateSmartWrite} from '../../shared/contracts/smart-filter.contract'
import {applyWorkSetRetirementSchema} from './work-set-retirement.schema'
import {readWorkSets,writeWorkSet as persistWorkSet} from './work-sets'
import {validateWorkWrite} from '../../shared/contracts/work-set.contract'
import {applyWorkMediaSchema} from '../work-mode/work-media.schema'
import {validateWorkScope,workId} from '../../shared/contracts/work-set.contract'
import { ActiveLibraryHostError, type ActiveLibraryHost, type ActiveLibraryHostErrorCode, type ActiveLibraryHostState } from '../../shared/contracts/active-library.contract'
import type { TagIntentCommit } from '../../shared/contracts/independent-tag-intent.contract'
import { applyTagIntentSchema } from '../independent-tags/tag-intent.schema'
import { existingTagIntent, insertTagIntent, readTagIntentContext, tagIntentFail, validateTagIntentCommit, type TagIntentBinding } from '../independent-tags/tag-intent-storage'
import { existingTagBatch, insertTagBatch, tagBatchInputs } from '../independent-tags/tag-batch-storage'
import { prepareTagIntentBackup, withTagIntentGrowthCap, type TagIntentTestHooks } from '../independent-tags/tag-intent-backup'
import { applyTagExecutionSchema } from '../independent-tags/tag-execution.schema'
import { readTagExecution, seedTagCurrent, type TagExecutionBinding } from '../independent-tags/tag-execution-storage'
import { applyTagDecisionSchema } from '../independent-tags/tag-decision.schema'
import { readTagDecisionContext, writeTagDecision } from '../independent-tags/tag-decision-storage'
import { applyBackgroundAnalysisSchema } from '../background-analysis/background-analysis.schema'
import { readBackgroundAnalysis, validateBackgroundConfig, writeBackgroundConfig } from '../background-analysis/background-analysis-storage'
import { applyBackgroundOcrSchema } from '../background-ocr/background-ocr.schema'
import {applyBasicAnalysisSchema} from '../background-analysis/basic-analysis.schema'
import {validateExecutionConfiguration,writeExecutionConfiguration,readExecution} from '../background-analysis/background-execution-storage'
import { readBackgroundOcr, validateBackgroundOcrPermission, writeBackgroundOcrPermission, type BackgroundOcrAuthority } from '../background-ocr/background-ocr-storage'
import { assertLibraryDataSchema } from './library-materialization.internal'
import type { LibraryManifestDeclaration } from './library-manifest.tracer'
import type { ExclusiveLibraryLockLease } from './active-library-session'

interface MaintenanceBinding extends TagIntentBinding {
  root: string
  control: string
  manifestDeclaration: LibraryManifestDeclaration
  lock: { lease: ExclusiveLibraryLockLease }
}

/** Private infrastructure seam supplied by the trusted platform composition. */
export interface PreparedHostBackup {
  pageCap: number
  /** Platform journal handoff, inside the authority transaction before DDL. */
  beginTransaction?(): void
  /** Private qualification marker, executed inside the same DDL transaction. */
  recordCommit?(): void
  /** Resolves only after physical target/process release; committed is a DB fact. */
  finish?(committed: boolean): Promise<void>
}

export interface HostMaintenanceStorage {
  prepareBackup: (...args: Parameters<typeof prepareTagIntentBackup>) => Promise<PreparedHostBackup>
  withGrowthCap: typeof withTagIntentGrowthCap
}

interface HostMaintenanceAccess<B extends MaintenanceBinding> {
  current(): { binding?: B; state: ActiveLibraryHostState; businessSuspended: boolean }
  enqueueLifecycle<T>(operation: () => Promise<T>): Promise<T>
  inFlight(): Iterable<Promise<unknown>>
  prepareConnection?(active: B): () => void
  run<T>(operation: (active: B) => Promise<T> | T): Promise<T>
  quarantine(active: B): void
  stateError(state: ActiveLibraryHostState): ActiveLibraryHostError
  hostError(code: ActiveLibraryHostErrorCode): ActiveLibraryHostError
  smartSpace?(active:B):string|null
  verifyCreativeSources?(active:B,request:CreativeSave,proof?:CreativeApproval):Promise<void>
  verifyUsageOriginal?(active:B,request:UsageSave):Promise<void>
  executionBinding(active: B): TagExecutionBinding
  ocrBinding(active: B): B & { ocrAuthority: BackgroundOcrAuthority }
  ocrAuthority: BackgroundOcrAuthority
  hooks?: TagIntentTestHooks
}

/** Fixed domain intents behind the Host's existing public Interface. */
export function createHostSchemaMaintenance<B extends MaintenanceBinding>(
  access: HostMaintenanceAccess<B>,
  storage: HostMaintenanceStorage = { prepareBackup: prepareTagIntentBackup, withGrowthCap: withTagIntentGrowthCap }
) {
  let admissionClosed = false
  let ocrGrantEpoch = 0
  const revokeBackgroundOcr = () => { ocrGrantEpoch++; access.ocrAuthority.grant = undefined }
  const isCurrent = (active: B) => {
    const current = access.current()
    return current.binding === active && current.state === 'ready' && !current.businessSuspended
  }

  const maintain = <T>(storageFailure: string | null, operation: (active: B, prepareBackup: (recheck: () => void, signal?: AbortSignal) => Promise<PreparedHostBackup>) => Promise<T>, onError?: () => void): Promise<T> => access.enqueueLifecycle(async () => {
    const current = access.current()
    if (!current.binding || current.state !== 'ready') throw access.stateError(current.state)
    if (current.businessSuspended) throw access.hostError('library-quiescing')
    const active = current.binding
    let resumeBackupConnection: (() => void) | undefined
    const prepareBackup = (recheck: () => void, signal?: AbortSignal) => {
      resumeBackupConnection ??= access.prepareConnection?.(active)
      return storage.prepareBackup(active, recheck, signal, access.hooks)
    }
    admissionClosed = true
    try {
      // Maintenance is outside inFlight, so it never drains its own task.
      await Promise.allSettled(Array.from(access.inFlight()))
      const result = await active.lock.lease.runWhileHeld(() => operation(active, prepareBackup))
      if (result.kind !== 'completed') {
        access.quarantine(active)
        throw access.hostError('library-lock-invalid')
      }
      return result.value
    } catch (error) {
      onError?.()
      if (error instanceof Error && ['TAG_INTENT_SETTINGS_RESTORE_FAILED', 'TAG_INTENT_BACKUP_SETTLEMENT_FAILED'].includes(error.message)) access.quarantine(active)
      if (storageFailure === null || error instanceof ActiveLibraryHostError) throw error
      return tagIntentFail(storageFailure)
    } finally { resumeBackupConnection?.(); admissionClosed = false }
  })

  const commit = async <T>(active: B, backup: PreparedHostBackup | null, write: () => T, ocr = false, beforeWrite?:()=>Promise<void>): Promise<T> => {
    let committed = false
    try {
      if (beforeWrite) await beforeWrite()
      const transaction = () => {
        const value = active.database.transaction(() => {
          backup?.beginTransaction?.()
          const result = write()
          backup?.recordCommit?.()
          return result
        })()
        committed = true // Before settings restoration or acknowledgement can fail.
        return value
      }
      const value = backup ? storage.withGrowthCap(active.database, backup.pageCap, transaction) : transaction()
      try { access.hooks?.afterCommit?.() }
      catch {
        if (ocr) throw Error('BACKGROUND_OCR_ACK_UNCERTAIN')
        return tagIntentFail('TAG_INTENT_ACK_UNCERTAIN')
      }
      return value
    } finally {
      try { await backup?.finish?.(committed) }
      catch { throw Error('TAG_INTENT_BACKUP_SETTLEMENT_FAILED') }
    }
  }

  const enableTagExecution: ActiveLibraryHost['enableTagExecution'] = (input, signal) => maintain('TAG_EXECUTION_STORAGE_FAILED', async (active, prepareBackup) => {
    const check = () => {
      access.executionBinding(active)
      if (!isCurrent(active) || signal?.aborted) tagIntentFail('TAG_INTENT_SCOPE_EXPIRED')
      const context = readTagIntentContext(active, input)
      if (input.sessionToken !== active.notebookSession) tagIntentFail('TAG_INTENT_SESSION_EXPIRED')
      return context
    }
    const context = check()
    if (context.schemaVersion >= 10) return
    if (context.schemaVersion !== 9 || input.expectedSchemaVersion !== 9 || !input.allowUpgrade) tagIntentFail('TAG_EXECUTION_UPGRADE_REQUIRED')
    const backup = await prepareBackup(() => { check() }, signal)
    await commit(active, backup, () => {
      check(); applyTagExecutionSchema(active.database); seedTagCurrent(access.executionBinding(active))
      access.hooks?.afterDdl?.(); assertLibraryDataSchema(active.database)
      access.hooks?.beforeCommit?.()
    })
  })

  const configureBackgroundOcr: ActiveLibraryHost['configureBackgroundOcr'] = (input, signal) => {
    // Revoke synchronously, before even lifecycle enqueue; audit rows are not grants.
    revokeBackgroundOcr()
    const grantEpoch = ocrGrantEpoch
    return maintain(null, async (active, prepareBackup) => {
      const check = () => {
        if (grantEpoch !== ocrGrantEpoch || !isCurrent(active)) throw Error('BACKGROUND_OCR_SCOPE_EXPIRED')
        return validateBackgroundOcrPermission(access.ocrBinding(active), input, signal)
      }
      const prior = check()
      if (prior.schemaVersion === 12 && !input.allowUpgrade) throw Error('BACKGROUND_OCR_UPGRADE_REQUIRED')
      const backup = prior.schemaVersion === 12 ? await prepareBackup(() => { check() }, signal) : null
      await commit(active, backup, () => {
        check(); applyBackgroundOcrSchema(active.database); access.hooks?.afterDdl?.()
        writeBackgroundOcrPermission(access.ocrBinding(active), input)
        assertLibraryDataSchema(active.database); access.hooks?.beforeCommit?.()
      }, true)
      if (signal?.aborted || grantEpoch !== ocrGrantEpoch) throw Error('BACKGROUND_OCR_SCOPE_EXPIRED')
      if (input.enabled) access.ocrAuthority.grant = { session: active.notebookSession, revision: input.expectedRevision + 1, runtime: input.runtimeFingerprint }
      return readBackgroundOcr(access.ocrBinding(active), input)
    }, revokeBackgroundOcr)
  }

  const configureBackgroundAnalysis: ActiveLibraryHost['configureBackgroundAnalysis'] = (input, signal) => maintain('BACKGROUND_STORAGE_FAILED', async (active, prepareBackup) => {
    const check = () => {
      access.executionBinding(active)
      if (!isCurrent(active)) tagIntentFail('BACKGROUND_SCOPE_EXPIRED')
      return validateBackgroundConfig(active, input, signal)
    }
    const prior = check()
    if (prior.schemaVersion !== input.expectedSchemaVersion) tagIntentFail('BACKGROUND_CONFLICT')
    if (prior.schemaVersion < 12 && !input.allowUpgrade) tagIntentFail('BACKGROUND_UPGRADE_REQUIRED')
    const backup = prior.schemaVersion < 12 ? await prepareBackup(() => { check() }, signal) : null
    await commit(active, backup, () => {
      check()
      if (prior.schemaVersion < 10) { applyTagExecutionSchema(active.database); seedTagCurrent(access.executionBinding(active)) }
      applyTagDecisionSchema(active.database); applyBackgroundAnalysisSchema(active.database)
      access.hooks?.afterDdl?.(); writeBackgroundConfig(active, input, signal)
      assertLibraryDataSchema(active.database); access.hooks?.beforeCommit?.()
    })
    return readBackgroundAnalysis(active, input)
  })

  const enableVectorIntake = (input:import('../../shared/contracts/vector-trace.contract').VectorIntake,
    checkSource:(active:B)=>Promise<void>,signal?:AbortSignal)=>maintain(null,async(active,prepareBackup)=>{
    const check=()=>{
      if (!isCurrent(active) || signal?.aborted || input.libraryIdentity!==active.identity ||
          input.generation!==active.generation || input.sessionToken!==active.notebookSession) {
        throw access.hostError('library-generation-conflict')
      }
    }
    check()
    const version=Number(active.database.pragma('user_version',{simple:true}))
    if (isKnownLibrarySchemaVersion(version,19)) return
    if (input.expectedSchemaVersion!==version || input.allowUpgrade!==true) {
      throw new ActiveLibraryHostError('vector-upgrade-required','请核对并确认将素材库升级至 v19。')
    }
    const backup=await prepareBackup(check,signal)
    await commit(active,backup,()=>{
      check()
      applyVectorLibrarySchema(active.database)
      if (version<10) seedTagCurrent(access.executionBinding(active))
      access.hooks?.afterDdl?.()
      assertLibraryDataSchema(active.database)
      access.hooks?.beforeCommit?.()
    },false,()=>checkSource(active))
  })

  const correctOcr:ActiveLibraryHost['correctOcr']=async input=>{
    const needsUpgrade=(active:B)=>{
      const current=checkCorrection(active,input)
      if(!current.visual || isKnownLibrarySchemaVersion(current.schemaVersion,20))return false
      if(input.allowUpgrade!==true || input.expectedSchemaVersion!==current.schemaVersion)
        throw new ActiveLibraryHostError('library-operation-failed','OCR_EDIT_UPGRADE_REQUIRED')
      return true
    }
    const saved=await access.run(active=>needsUpgrade(active)?null:persistCorrection(active,input))
    if(saved)return saved
    return maintain(null,async(active,prepareBackup)=>{
      const check=()=>{
        if(!isCurrent(active)||!needsUpgrade(active))throw access.hostError('library-generation-conflict')
      }
      check()
      const backup=await prepareBackup(check)
      return commit(active,backup,()=>{
        check()
        const version=Number(active.database.pragma('user_version',{simple:true}))
        applyTranscriptionSchema(active.database)
        if(version<10)seedTagCurrent(access.executionBinding(active))
        access.hooks?.afterDdl?.()
        assertLibraryDataSchema(active.database)
        const result=persistCorrection(active,input)
        access.hooks?.beforeCommit?.()
        return result
      })
    })
  }

  const saveCreativeNote:ActiveLibraryHost['saveCreativeNote']=async(input,proof)=>{
    const request=validateCreativeSave(input)
    const check=(active:B)=>{
      if(!isCurrent(active))throw access.hostError('library-generation-conflict')
      return checkCreativeSave(active,request,proof)
    }
    const verify=async(active:B)=>{
      if(!check(active).entry)return
      if(!access.verifyCreativeSources)return revokedReview()
      await access.verifyCreativeSources(active,request,proof)
    }
    const write=async(active:B)=>{
      await verify(active)
      if(!isCurrent(active))throw access.hostError('library-generation-conflict')
      return active.database.transaction(()=>persistCreativeNote(active,request,proof))()
    }
    const needsUpgrade=await access.run(active=>Number(active.database.pragma('user_version',{simple:true}))<21)
    if(!needsUpgrade)return access.run(write)
    return maintain(null,async(active,prepareBackup)=>{
      const version=check(active).view.schemaVersion
      if(version>=21)return write(active)
      const backup=await prepareBackup(()=>{check(active)})
      return commit(active,backup,()=>{
        check(active)
        applyCreativeSchema(active.database)
        if(version<10)seedTagCurrent(access.executionBinding(active))
        access.hooks?.afterDdl?.()
        assertLibraryDataSchema(active.database)
        const saved=persistCreativeNote(active,request,proof,version)
        access.hooks?.beforeCommit?.()
        return saved
      },false,()=>verify(active))
    })
  }

  const upgradeLibrary: ActiveLibraryHost['upgradeLibrary'] = input => maintain(null, async (active, prepareBackup) => {
    const check = () => {
      if (!isCurrent(active) || active.identity !== input.libraryIdentity || active.generation !== input.generation) throw access.hostError('library-generation-conflict')
    }
    check()
    if (!readLibraryFormat(active).outdated) return readLibraryFormat(active)
    const backup = await prepareBackup(check)
    await commit(active, backup, () => {
      check()
      const version = Number(active.database.pragma('user_version', { simple: true }))
      applyCreativeSchema(active.database)
      if (version < 10) seedTagCurrent(access.executionBinding(active))
      access.hooks?.afterDdl?.()
      assertLibraryDataSchema(active.database)
      access.hooks?.beforeCommit?.()
    })
    return readLibraryFormat(active)
  })

  const saveAssetUsage:ActiveLibraryHost['saveAssetUsage']=async input=>{
    const request=validateUsageSave(input)
    const verify=async(active:B)=>{
      const view=checkUsageSave(active,request)
      if (!request.entry.checked || view.receipt) return
      if (!access.verifyUsageOriginal) throw new ActiveLibraryHostError('asset-usage-conflict','原件核对不可用。')
      await access.verifyUsageOriginal(active,request)
    }
    const write=async(active:B)=>{
      await verify(active)
      if(!isCurrent(active))throw access.hostError('library-generation-conflict')
      return active.database.transaction(()=>persistAssetUsage(active,request))()
    }
    const needsUpgrade=await access.run(active=>Number(active.database.pragma('user_version',{simple:true}))<18)
    if(!needsUpgrade)return access.run(write)
    return maintain(null,async(active,prepareBackup)=>{
      const check=()=>{
        if(!isCurrent(active))throw access.hostError('library-generation-conflict')
        checkUsageSave(active,request)
      }
      check()
      const version=Number(active.database.pragma('user_version',{simple:true}))
      if(version>=18)return write(active)
      const backup=await prepareBackup(check)
      return commit(active,backup,()=>{
        check()
        applyAssetUsageSchema(active.database)
        if(version<10)seedTagCurrent(access.executionBinding(active))
        access.hooks?.afterDdl?.()
        assertLibraryDataSchema(active.database)
        const saved=persistAssetUsage(active,request)
        access.hooks?.beforeCommit?.()
        return saved
      },false,()=>verify(active))
    })
  }

  const writeSmartFilter:ActiveLibraryHost['writeSmartFilter']=async input=>{
    const request=validateSmartWrite(input)
    const bind=(active:B)=>({...active,smartSpace:()=>access.smartSpace?.(active)??null})
    const needsUpgrade=await access.run(active=>Number(active.database.pragma('user_version',{simple:true}))<17)
    if(!needsUpgrade)return access.run(active=>active.database.transaction(()=>persistSmartFilter(bind(active),request))())
    return maintain(null,async(active,prepareBackup)=>{
      const check=()=>{
        if(!isCurrent(active))throw access.hostError('library-generation-conflict')
        checkSmartWrite(bind(active),request)
      }
      check()
      const version=Number(active.database.pragma('user_version',{simple:true}))
      if(version>=17)return active.database.transaction(()=>persistSmartFilter(bind(active),request))()
      const backup=await prepareBackup(check).catch(error=>{
        if (!(error instanceof Error)) throw error
        switch (error.message) {
          case 'TAG_INTENT_SPACE_REQUIRED':
          case 'BACKUP_SPACE_REQUIRED':
            throw new ActiveLibraryHostError('library-upgrade-space-required','素材库所在磁盘的备份和升级空间不足。请释放空间后重新保存，筛选尚未写入。')
          case 'TAG_INTENT_SPACE_UNKNOWN':
          case 'BACKUP_SPACE_UNKNOWN':
            throw new ActiveLibraryHostError('library-upgrade-backup-unavailable','无法确认升级所需的磁盘空间。请检查素材库所在磁盘后重试，筛选尚未写入。')
          case 'TAG_INTENT_BACKUP_UNSUPPORTED':
            throw new ActiveLibraryHostError('library-upgrade-backup-unavailable','当前存储环境不支持升级前的数据库备份。请先将完整备份恢复到支持升级的位置，筛选尚未写入。')
          default:
            throw error
        }
      })
      return commit(active,backup,()=>{
        check()
        applySmartFilterSchema(active.database)
        if(version<10)seedTagCurrent(access.executionBinding(active))
        access.hooks?.afterDdl?.()
        assertLibraryDataSchema(active.database)
        const saved=persistSmartFilter(bind(active),request)
        access.hooks?.beforeCommit?.()
        return saved
      })
    })
  }
  const writeWorkSet:ActiveLibraryHost['writeWorkSet']=async(input,device,layout)=>{
    const request=validateWorkWrite(input)
    const needsUpgrade=await access.run(active=>Number(active.database.pragma('user_version',{simple:true}))<16)
    if(!needsUpgrade)return access.run(active=>persistWorkSet(active,request,device,layout))
    return maintain(null,async(active,prepareBackup)=>{
      const check=()=>{
        if(!isCurrent(active)||active.identity!==request.libraryIdentity||active.generation!==request.generation||active.notebookSession!==request.sessionToken)throw access.hostError('library-generation-conflict')
        const catalog=readWorkSets(active,request,device),command=request.command
        if(command.kind!=='create'&&!catalog.sets.some(set=>set.id===command.id&&set.revision===command.expectedRevision))throw new ActiveLibraryHostError('work-set-conflict','工作集已变化，未执行迁移，请重新核对。')
        return catalog
      }
      const prior=check()
      if(!prior.requiresUpgrade)return persistWorkSet(active,request,device,layout)
      if(!request.allowUpgrade)throw new ActiveLibraryHostError('work-set-upgrade-required','确认升级至 v16将移除工作集历史备注和用色，保留素材笔记、独立色板和原件；旧版应用无法打开。')
      const backup=await prepareBackup(()=>{check()})
      return commit(active,backup,()=>{
        check();const version=Number(active.database.pragma('user_version',{simple:true}))
        applyWorkSetRetirementSchema(active.database)
        if(version<10)seedTagCurrent(access.executionBinding(active))
        access.hooks?.afterDdl?.();assertLibraryDataSchema(active.database)
        const saved=persistWorkSet(active,request,device,layout);access.hooks?.beforeCommit?.();return saved
      })
    })
  }
  const enableWorkMedia:ActiveLibraryHost['enableWorkMedia']=input=>maintain(null,async(active,prepareBackup)=>{
    const scope=validateWorkScope({libraryIdentity:input.libraryIdentity,generation:input.generation})
    const check=()=>{if(!isCurrent(active)||active.identity!==scope.libraryIdentity||active.generation!==scope.generation||active.notebookSession!==workId(input.sessionToken))throw access.hostError('library-generation-conflict')}
    check();const version=Number(active.database.pragma('user_version',{simple:true}));if(version>=15)return
    if(input.allowUpgrade!==true||input.expectedSchemaVersion!==version)throw new ActiveLibraryHostError('work-set-upgrade-required','请核对并确认视频参考存储升级至 v15；旧版应用将无法打开此库。')
    const backup=await prepareBackup(check)
    await commit(active,backup,()=>{check();applyWorkMediaSchema(active.database);if(version<10)seedTagCurrent(access.executionBinding(active));access.hooks?.afterDdl?.();assertLibraryDataSchema(active.database);access.hooks?.beforeCommit?.()})
  })
  const enableBasicAnalysis:ActiveLibraryHost['enableBasicAnalysis']=(input,signal)=>maintain(null,async (active,prepareBackup)=>{
    const check=()=>{access.executionBinding(active);if(!isCurrent(active)||signal?.aborted||input.sessionToken!==active.notebookSession)tagIntentFail('BACKGROUND_SCOPE_EXPIRED');return readBackgroundAnalysis(active,input)}
    const prior=check();if(prior.schemaVersion>=14)return
    if(!input.allowUpgrade||prior.schemaVersion!==input.expectedSchemaVersion)tagIntentFail('BASIC_UPGRADE_REQUIRED')
    const backup=await prepareBackup(()=>{check()},signal)
    await commit(active,backup,()=>{check();applyBasicAnalysisSchema(active.database);if(prior.schemaVersion<10)seedTagCurrent(access.executionBinding(active));access.hooks?.afterDdl?.();assertLibraryDataSchema(active.database);access.hooks?.beforeCommit?.()})
  })
  const configureBackgroundExecution:ActiveLibraryHost['configureBackgroundExecution']=(input,signal)=>maintain(null,async (active,prepareBackup)=>{
    const check=()=>{access.executionBinding(active);if(!isCurrent(active)||signal?.aborted)tagIntentFail('BACKGROUND_SCOPE_EXPIRED');return validateExecutionConfiguration(active,input)}
    const prior=check();if(prior.schemaVersion<14&&!input.allowUpgrade)tagIntentFail('BASIC_UPGRADE_REQUIRED')
    const backup=prior.schemaVersion<14?await prepareBackup(()=>{check()},signal):null
    await commit(active,backup,()=>{check();applyBasicAnalysisSchema(active.database);if(prior.schemaVersion<10)seedTagCurrent(access.executionBinding(active));writeExecutionConfiguration(active,input);access.hooks?.afterDdl?.();assertLibraryDataSchema(active.database);access.hooks?.beforeCommit?.()})
    return readExecution(active,input)
  })

  const decideTag: ActiveLibraryHost['decideTag'] = (input, signal) => {
    if (input.decision === 'confirm' || !input.allowUpgrade) return access.run(active => {
      if (signal?.aborted) tagIntentFail('TAG_DECISION_CANCELLED')
      active.database.transaction(() => writeTagDecision(active, input))()
      return readTagExecution(access.executionBinding(active), input)
    })
    return maintain('TAG_DECISION_STORAGE_FAILED', async (active, prepareBackup) => {
      const check = () => {
        access.executionBinding(active)
        if (!isCurrent(active) || signal?.aborted) tagIntentFail('TAG_DECISION_CANCELLED')
        const context = readTagDecisionContext(active, input)
        if (context.sessionToken !== input.sessionToken) tagIntentFail('TAG_INTENT_SESSION_EXPIRED')
        return context
      }
      const context = check()
      const backup = context.schemaVersion < 11 ? await prepareBackup(() => { check() }, signal) : null
      await commit(active, backup, () => {
        check(); applyTagDecisionSchema(active.database); access.hooks?.afterDdl?.()
        writeTagDecision(active, input); assertLibraryDataSchema(active.database); access.hooks?.beforeCommit?.()
      })
      return readTagExecution(access.executionBinding(active), input)
    })
  }

  const persistTagIntents = <T>(inputs: readonly TagIntentCommit[], existing: (active: B) => T | undefined, insert: (active: B) => T, signal?: AbortSignal): Promise<T> => maintain('TAG_INTENT_STORAGE_FAILED', async (active, prepareBackup) => {
    const input = inputs[0]
    const check = () => {
      const lease = active.lock.lease.inspect()
      if (lease.state !== 'held' || lease.libraryIdentity !== active.identity || lease.libraryGeneration !== active.generation) {
        access.quarantine(active)
        throw access.hostError('library-lock-invalid')
      }
      if (!isCurrent(active)) tagIntentFail('TAG_INTENT_SCOPE_EXPIRED')
      for (const item of inputs) validateTagIntentCommit(active, item, signal)
    }
    check()
    const prior = existing(active)
    if (prior) return prior
    const context = readTagIntentContext(active, input)
    if (context.schemaVersion !== input.expectedSchemaVersion) return tagIntentFail('TAG_INTENT_REVIEW_STALE')
    if (context.schemaVersion < 9 && !input.allowUpgrade) return tagIntentFail('TAG_INTENT_UPGRADE_REQUIRED')
    const backup = context.schemaVersion < 9 ? await prepareBackup(check, signal) : null
    return commit(active, backup, () => {
      check(); applyTagIntentSchema(active.database); access.hooks?.afterDdl?.()
      const saved = insert(active)
      // Intent's historical hook order differs from the other domains.
      access.hooks?.beforeCommit?.(); assertLibraryDataSchema(active.database)
      return saved
    })
  })

  const saveTagIntent: ActiveLibraryHost['saveTagIntent'] = (input, signal) => persistTagIntents([input], active => existingTagIntent(active, input), active => insertTagIntent(active, input), signal)
  const saveTagBatch: ActiveLibraryHost['saveTagBatch'] = (input, signal) => persistTagIntents(tagBatchInputs(input), active => existingTagBatch(active, input), active => insertTagBatch(active, input), signal)

  return { upgradeLibrary,correctOcr,enableVectorIntake,saveCreativeNote,saveAssetUsage,writeSmartFilter,writeWorkSet, enableWorkMedia,enableTagExecution, enableBasicAnalysis, configureBackgroundExecution, configureBackgroundAnalysis, configureBackgroundOcr, decideTag, saveTagIntent, saveTagBatch, revokeBackgroundOcr, isAdmissionClosed: () => admissionClosed }
}
