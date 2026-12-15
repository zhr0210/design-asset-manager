import {validateNotebook} from '../../../../shared/contracts/asset-notebook.contract'
import {WorkspaceConnectionError} from '../../../../shared/client/workspace-connection-error'
import { holdWorkspaceDraft, removeWorkspaceDraft, recoveredWorkspaceDraft, suspendRecoveredWorkspaceDraft } from '../../../workspace-drafts'
import type {NotebookAdapter} from '../../gallery/NotebookDialog'
import type {Notebook} from '../../gallery/focus-notes'
import type {NotebookSnapshot,NotebookScope,NotebookSaveRequest} from '../../../../shared/contracts/asset-notebook.contract'
interface Result<T>{success:boolean;value?:T;code?:string;error?:string}
interface Api {
  notebookRead:(scope:NotebookScope)=>Promise<Result<NotebookSnapshot>>
  notebookSave:(input:NotebookSaveRequest)=>Promise<Result<NotebookSnapshot>>
}
type Book=NotebookSnapshot['book']
type DraftBase=Pick<NotebookSnapshot,'revision'|'sourceRef'|'book'> & {submitted?:Book|'draft'}
const equal=(a:Book,b:Book)=>JSON.stringify(validateNotebook(a))===JSON.stringify(validateNotebook(b))

export function createNotebookSession(scope:{libraryIdentity:string;generation:string},getApi:()=>Api|undefined):NotebookAdapter & {dispose():void;hasUnsaved():boolean;hasTransient():boolean} {
  let transient=false,live=true,books:Notebook={}
  const snapshots=new Map<string,NotebookSnapshot>()
  const pending=new Map<string,Promise<Notebook>>()
  const reconciliations=new Map<string,symbol>()
  const submitting=new Set<string>()
  const unverified=new Map<string,Book>()
  const assertLive=()=>{if(!live)throw Error('素材库已关闭，旧笔记会话不可保存。')}
  const unwrap=(result:Result<NotebookSnapshot>)=>{
    assertLive()
    if(!result?.success||!result.value){
      throw Object.assign(Error(result?.error||'笔记服务暂不可用，请重试。'),{code:result?.code})
    }
    return result.value
  }
  const dirty=(id:string)=>{
    if (!books[id]) return false
    const snapshot=snapshots.get(id)
    try {return unverified.has(id)||!snapshot||!equal(books[id],snapshot.book)}
    catch {return true}
  }
  const draftScope=(id:string)=>({...scope,kind:'notebook' as const,entityId:id})
  const checkpoint=(id:string)=>{
    const base=snapshots.get(id)
    if(!base)return
    if(!dirty(id)){removeWorkspaceDraft(draftScope(id));return}
    const submitted=unverified.get(id)
    holdWorkspaceDraft(draftScope(id),books[id],{
      revision:base.revision,sourceRef:base.sourceRef,book:base.book,
      ...(submitted?{submitted:equal(submitted,books[id])?'draft':submitted}:{})
    })
  }
  const recover=(id:string,snapshot:NotebookSnapshot)=>{
    const recovered=recoveredWorkspaceDraft(draftScope(id))
    if(!recovered){
      snapshots.set(id,snapshot)
      books={...books,[id]:snapshot.book}
      return books
    }
    const base=recovered.base as DraftBase
    if(base.sourceRef!==snapshot.sourceRef){
      suspendRecoveredWorkspaceDraft(draftScope(id))
      throw Error('预览版本已变化，恢复草稿仍保留，暂不可合并。')
    }
    const draft=validateNotebook(recovered.value)
    const submitted=base.submitted==='draft'?draft:base.submitted&&validateNotebook(base.submitted)
    books={...books,[id]:draft}
    if(snapshot.revision>base.revision && equal(snapshot.book,submitted??draft)){
      snapshots.set(id,snapshot)
      checkpoint(id)
    }else{
      snapshots.set(id,{...snapshot,revision:base.revision,book:validateNotebook(base.book)})
      if(submitted)unverified.set(id,submitted)
    }
    return books
  }
  return {
    setTransient:value=>{transient=value},
    load:()=>books,
    dirty:(id?:string)=>id?dirty(id):Object.keys(books).some(dirty),
    needsReview:id=>unverified.has(id),
    hold:next=>{assertLive();books=next;for(const id of Object.keys(books))checkpoint(id)},
    ensure:async id=>{
      assertLive()
      if(snapshots.has(id)&&dirty(id))return books
      const existing=pending.get(id)
      if(existing)return existing
      const api=getApi()
      if(!api)throw Error('笔记服务暂不可用，请重试。')
      const previous=snapshots.get(id)
      const task=api.notebookRead({...scope,assetId:id}).then(result=>{
        const snapshot=unwrap(result)
        if (previous!==snapshots.get(id)||dirty(id)) return books
        return recover(id,snapshot)
      })
      pending.set(id,task)
      try{return await task}finally{pending.delete(id)}
    },
    requiresUpgrade:id=>snapshots.get(id)?.requiresUpgrade===true,
    save:async(_next,id,allowUpgrade=false)=>{
      assertLive()
      const snapshot=id&&snapshots.get(id)
      if(!id||!snapshot)throw Error('请先完成笔记读取。')
      if(submitting.has(id)||unverified.has(id))throw new WorkspaceConnectionError('上次保存尚未确认。请先核对保存结果，当前草稿仍保留。')
      const api=getApi()
      if(!api)throw Error('笔记服务暂不可用，请重试。')
      const book=validateNotebook(books[id])
      reconciliations.delete(id)
      submitting.add(id)
      unverified.set(id,book)
      checkpoint(id)
      try{
        const result=await api.notebookSave({...scope,assetId:id,book,sessionToken:snapshot.sessionToken,
          sourceRef:snapshot.sourceRef,expectedRevision:snapshot.revision,allowUpgrade})
        assertLive()
        if(result?.success===false)unverified.delete(id)
        const saved=unwrap(result)
        if(saved.sourceRef!==snapshot.sourceRef||saved.sessionToken!==snapshot.sessionToken||
          saved.revision!==snapshot.revision+1||!equal(saved.book,book)){
          throw new WorkspaceConnectionError('保存回执与提交内容不一致。请先核对，当前草稿仍保留。')
        }
        unverified.delete(id)
        snapshots.set(id,saved)
        if(!saved.requiresUpgrade)for(const value of snapshots.values())value.requiresUpgrade=false
      } finally {
        submitting.delete(id)
        if(live)checkpoint(id)
      }
    },
    reconcile:async id=>{
      assertLive()
      const api=getApi(),previous=snapshots.get(id)
      if(!api||!books[id]||!previous)throw Error('请先读取笔记。')
      if(submitting.has(id))throw Error('保存尚未结束。')
      const operation=Symbol()
      reconciliations.set(id,operation)
      const latest=unwrap(await api.notebookRead({...scope,assetId:id}))
      if(reconciliations.get(id)!==operation||snapshots.get(id)!==previous)throw Error('较新的笔记操作已取代本次核对，当前草稿仍保留。')
      if(latest.sourceRef!==previous.sourceRef||latest.sessionToken!==previous.sessionToken||latest.revision<previous.revision)
        throw Error('笔记会话或预览版本已变化，当前草稿保留。')
      const draft=books[id],submitted=unverified.get(id)
      const unchanged=latest.revision===previous.revision&&equal(latest.book,previous.book)
      const confirmed=latest.revision>previous.revision&&equal(latest.book,submitted??draft)
      if(!unchanged&&!confirmed){
        const changed=draft.pages.filter(page=>[previous.book,latest.book].every(book=>
          JSON.stringify(page)!==JSON.stringify(book.pages.find(p=>p.id===page.id))))
        const copies=changed.map(p=>({...p,id:crypto.randomUUID(),name:(p.name.slice(0,32)+'（冲突草稿）').slice(0,40)}))
        const merged=validateNotebook({pages:[...latest.book.pages,...copies],active:copies[0]?.id||latest.book.active})
        books={...books,[id]:merged}
      }
      unverified.delete(id)
      snapshots.set(id,latest)
      checkpoint(id)
      return books
    },
    saveLabel:'笔记已保存到当前素材库，原图未改变。',
    hasUnsaved:()=>transient||Object.keys(books).some(dirty),
    hasTransient:()=>transient,
    dispose:()=>{live=false;books={};snapshots.clear();pending.clear();reconciliations.clear();submitting.clear();unverified.clear()}
  }
}

let current:{key:string;session:ReturnType<typeof createNotebookSession>}|undefined
export function libraryNotebookSession(scope:{libraryIdentity:string;generation:string},getApi:()=>Api|undefined){
 if(!scope.libraryIdentity||!scope.generation)return createNotebookSession(scope,getApi)
 const key=JSON.stringify(scope);if(current?.key===key)return current.session
 clearLibraryNotebookSession();const session=createNotebookSession(scope,getApi);current={key,session};return session
}
export function hasUnsavedLibraryNotes(){return current?.session.hasUnsaved()===true}
export function hasTransientLibraryNotes(){return current?.session.hasTransient()===true}
export function clearLibraryNotebookSession(){current?.session.dispose();current=undefined}
