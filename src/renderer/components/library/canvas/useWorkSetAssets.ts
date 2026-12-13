import {useEffect,useMemo,useRef,useState} from 'react'
import type {Asset} from '../../../stores/asset.store'
import {mapSearchAsset} from '../../../stores/asset.store'
import {requireWorkspaceClient} from '../../../workspace-client'
import type {WorkScope} from '../../../../shared/contracts/work-set.contract'
import {useHostAssetSearch} from './useHostAssetSearch'

const noChanges:readonly Asset[]=[]
interface MemberRead {key:string;assets:Asset[];error:string;requested?:readonly string[]}

async function readMembers(scope:WorkScope,ids:readonly string[],current:()=>boolean) {
  const fetched:Asset[]=[]
  for (let offset=0;offset<ids.length;offset+=100) {
    const page=ids.slice(offset,offset+100)
    const rows=await requireWorkspaceClient().readSearchAssets({...scope,ids:page})
    if (!current()) return null
    const expected=new Set(page)
    for (const row of rows) {
      if (!row?.revision||!expected.delete(row.id)) throw Error('INVALID_WORK_MEMBER')
      fetched.push(mapSearchAsset(row,scope))
    }
  }
  return fetched
}

/** Work-set lookup has its own scoped query; the canvas page is not the library. */
export function useWorkSetAssets(scope:WorkScope,query:string,memberIds:readonly string[],assets:Asset[],enabled=true) {
  const key=useMemo(()=>{
    const byId=new Map(assets.map(asset=>[asset.id,asset]))
    return JSON.stringify([scope.libraryIdentity,scope.generation,memberIds.map(id=>{
      const asset=byId.get(id)
      return [id,asset?.revision,asset?.fileName,asset?.fileType,asset?.ocr?.revision,asset?.ocr?.evidenceId]
    })])
  },[scope.libraryIdentity,scope.generation,memberIds,assets])
  const search=useHostAssetSearch({state:enabled&&query.trim()?'ready':'closed',identity:scope.libraryIdentity,generation:scope.generation},query,'',[],noChanges)
  const [readback,setReadback]=useState<MemberRead>({key:'',assets:[],error:''})
  const epoch=useRef(0)
  useEffect(()=>{
    const seq=++epoch.current,valid=()=>seq===epoch.current
    const known=new Set(assets.map(a=>a.id)),missing=memberIds.filter(id=>!known.has(id))
    if (!missing.length) setReadback({key,assets:[],error:''})
    else void readMembers(scope,missing,valid).then(fetched=>{
      if (valid()&&fetched) setReadback({key,assets:fetched,error:''})
    }).catch(()=>{
      if (valid()) setReadback({key,assets:[],error:'部分参考暂不可读，成员与草稿保留，请重开后核对。'})
    })
    return ()=>{epoch.current++}
  },[key])

  async function recheck(savedIds:readonly string[]) {
    if (JSON.stringify(savedIds)!==JSON.stringify(memberIds)) return false
    const seq=++epoch.current,valid=()=>seq===epoch.current
    const fetched=await readMembers(scope,savedIds,valid)
    if (!valid()||!fetched) return false
    setReadback({key,assets:fetched,requested:savedIds,error:''})
    return true
  }
  const all=useMemo(()=>{
    const byId=new Map([...assets,...search.matches.map(m=>m.asset)].map(a=>[a.id,a]))
    if (readback.key===key) {
      // A missing row on explicit recheck invalidates even a previously visible card.
      for (const id of readback.requested??[]) byId.delete(id)
      for (const asset of readback.assets) byId.set(asset.id,asset)
    }
    return [...byId.values()]
  },[assets,readback,key,search.matches])
  const candidates=query.trim()?search.matches.map(m=>m.asset):assets.slice(0,100)
  return {...search,assets:all,recheck,candidates:candidates.filter(a=>!memberIds.includes(a.id)),error:search.error||(readback.key===key?readback.error:'')}
}
