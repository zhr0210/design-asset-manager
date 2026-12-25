import {useEffect, useRef, useState} from 'react'
import {validateUsageDraft, validateUsageEntry, type UsageDraft, type UsageSnapshot, type UsageRead} from '../../../../shared/contracts/asset-usage.contract'
import {requireWorkspaceClient} from '../../../workspace-client'
import {currentWorkspaceDraft, flushWorkspaceDrafts, holdWorkspaceDraft, removeWorkspaceDraft, suspendRecoveredWorkspaceDraft} from '../../../workspace-drafts'
import {mergeUsageDraft, startUsageDraft} from './usage-review'

type Target = Pick<UsageRead,'libraryIdentity'|'generation'|'assetId'|'assetRevision'>

export function useAssetUsage(target:Target,readOnly:boolean) {
  const {assetId,assetRevision,libraryIdentity,generation}=target
  const scope={libraryIdentity,generation,kind:'asset-usage' as const,entityId:assetId}
  const restore=()=>{
    const saved=!readOnly && currentWorkspaceDraft(scope)
    if (saved) try {return validateUsageDraft(saved.value)} catch {return null}
    return undefined
  }
  const [draft,setDraft]=useState<UsageDraft|null|undefined>(restore)
  const [view,setView]=useState<UsageSnapshot>()
  const [open,setOpen]=useState(()=>draft!==undefined)
  const [upgrade,setUpgrade]=useState(false)
  const [working,setWorking]=useState(false)
  const [missing,setMissing]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const live=useRef(true),busy=useRef(false)
  const waiting=Boolean(draft?.requestId)
  const changed=Boolean(draft && view && (draft.assetRevision!==assetRevision || draft.sourceGeneration!==view.sourceGeneration))
  const conflict=Boolean(view && draft && view.revision!==draft.expectedRevision)
  const permitUpgrade=Boolean(view && view.schemaVersion<18)

  function edit(next:UsageDraft) {
    if (readOnly || !live.current) return
    holdWorkspaceDraft(scope,next,null)
    setDraft(next)
    setNotice('')
    setError('')
    setMissing(false)
  }
  function finish(message:string) {
    if (currentWorkspaceDraft(scope)) removeWorkspaceDraft(scope)
    setDraft(undefined)
    setUpgrade(false)
    setMissing(false)
    setError('')
    setNotice(message)
  }
  function accept(value:UsageSnapshot) {
    if (value.assetId!==assetId || value.assetRevision!==assetRevision) throw Error('使用说明与当前素材不匹配。')
    setView(previous=>value.evidence || previous?.sourceGeneration!==value.sourceGeneration
      ? value : {...value,evidence:previous.evidence})
  }
  async function read(requestId?:string) {
    let latest:UsageSnapshot
    try {
      const result=await requireWorkspaceClient().library.assetUsage({...target,inspectSource:true,...(requestId && {requestId})})
      if (!live.current) return
      if (!result.success) throw Error(result.error)
      latest=result.value
      accept(latest)
    } catch (error) {
      if (live.current) {setView(undefined);setUpgrade(false)}
      throw error
    }
    if (requestId && draft) {
      if (latest.receipt?.requestId===requestId && latest.receipt.revision===draft.expectedRevision+1) {
        finish(latest.receipt.revision===latest.revision?'使用说明已保存。':'原请求已保存，现显示其他位置更新后的说明。')
      } else {
        setMissing(true)
        setError('未找到这次保存记录。请检查已记录内容，再决定是否继续编辑。')
      }
    }
  }
  async function run(action:()=>Promise<void>) {
    if (busy.current || !live.current) return
    busy.current=true
    setWorking(true)
    setError('')
    setNotice('')
    setMissing(false)
    try {await action()}
    catch (reason) {
      if (live.current) setError(reason instanceof Error?reason.message:'读取失败，请重试。')
    } finally {
      busy.current=false
      if (live.current) setWorking(false)
    }
  }

  useEffect(()=>{
    live.current=true
    function recover() {
      const current=restore()
      if (current!==undefined && !busy.current) {setDraft(current);setOpen(true)}
    }
    if (!readOnly) window.addEventListener('workspace-recovered-draft',recover)
    return ()=>{
      live.current=false
      window.removeEventListener('workspace-recovered-draft',recover)
      if (!readOnly && currentWorkspaceDraft(scope)) {
        suspendRecoveredWorkspaceDraft(scope)
        void flushWorkspaceDrafts().catch(()=>{})
      }
    }
  },[])
  useEffect(()=>{if (open) void run(()=>read())},[open])

  const save=()=>run(async()=>{
    if (!draft || !view || readOnly || waiting || conflict || changed || view.problem || (permitUpgrade && !upgrade)) return
    const entry=validateUsageEntry(draft.entry)
    if (entry.checked && !view.evidence?.checked) throw Error('请重新读取并检查原件。')
    const requestId='usage:'+crypto.randomUUID()
    const next={...draft,entry,requestId}
    edit(next)
    try {await flushWorkspaceDrafts()}
    catch {
      edit(draft)
      throw Error('草稿暂存失败，尚未提交。请检查连接后重试。')
    }
    if (!live.current) return
    const result=await requireWorkspaceClient().library.saveAssetUsage({...target,entry,requestId,
      expectedRevision:draft.expectedRevision,sourceGeneration:draft.sourceGeneration,
      sessionToken:view.sessionToken,allowUpgrade:permitUpgrade && upgrade}).catch(()=>undefined)
    if (!live.current) return
    if (result?.success && result.value.receipt?.requestId===requestId &&
      result.value.receipt.revision===draft.expectedRevision+1) {
      accept(result.value)
      finish('使用说明已保存。')
      return
    }
    if (result && !result.success && ['asset-usage-conflict','asset-usage-upgrade-required','library-generation-conflict'].includes(result.code??'')) {
      edit(draft)
      setError(result.error)
      await read()
      return
    }
    setError('使用说明保存结果未确认，已保留输入。请先检查记录。')
  })

  const merge=view && draft?mergeUsageDraft(draft,view):undefined
  return {open,setOpen,view,draft,notice,error,working,waiting,missing,conflict,changed,upgrade,setUpgrade,permitUpgrade,
    refresh:()=>run(()=>read(draft?.requestId)),save,edit,
    start:()=>{if (view && !view.problem) edit(startUsageDraft(view))},
    discard:()=>finish('已放弃本次修改。'),
    resume:()=>{if (draft && missing) edit({...draft,requestId:undefined})},
    overlapping:merge?.overlapping??[],
    merge:()=>{if (merge && !changed) edit(merge.next)}}
}
