import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { SIMILARITY_LIMIT, retrievalEncoder, type AssetSemanticSearchPage, type RetrievalQualification,
  type SimilarityReview, type SimilarityReviewRequest } from '../../shared/contracts/retrieval-workspace.contract'
import { projectAssetDiscovery } from '../../shared/workflows/asset-discovery.workflow'
import { readAssets } from '../library-lifecycle/active-library-asset-queries'
import { searchFolderMembers } from '../asset-search/folder-scope'
import type { VisualAdmission } from '../visual-ai/visual-admission'
import { retrievalView } from './space-migration'
import { decodeVector, sameEncoder } from './vector-storage'
import { comparePage, type ReviewedVector } from './ranking'

interface Page {
  owner:string
  key:string
  expires:number
  space:RetrievalQualification
  authorization?:AbortSignal
  example?:{id:string;view:string}
  rows:Array<{id:string;view:string;semantic:boolean}>
}
const expired=()=>Error('RETRIEVAL_REVIEW_EXPIRED')

export function similarityPages(d:{
  database:Database.Database
  canonical:Database.Database
  controllers:Map<string,AbortController>
  admission?:VisualAdmission
  servingSpace():RetrievalQualification|null
  assertAuthority():void
  filterColors?(ids:readonly string[],filter:SimilarityReviewRequest['search']['color'],signal:AbortSignal,measure:false):Promise<Map<string,unknown>>
}){
  const pages=new Map<string,Page>()
  const prune=()=>{
    for(const [id,page] of pages) if(page.expires<=Date.now()) pages.delete(id)
  }
  function remember(owner:string,key:string,space:RetrievalQualification,matches:AssetSemanticSearchPage['matches'],example?:Page['example'],authorization?:AbortSignal){
    if(matches.length<2)return
    prune()
    if(pages.size>=64)pages.delete(pages.keys().next().value!)
    const id=randomUUID()
    pages.set(id,{owner,key,space:structuredClone(space),expires:Date.now()+300000,example,authorization,
      rows:matches.slice(0,SIMILARITY_LIMIT).map(({asset,explanation})=>({
        id:asset.id,view:retrievalView(asset),semantic:explanation?.similarity!==undefined
      }))})
    return id
  }

  async function review({pageId,requestId,search}:SimilarityReviewRequest,key:string,owner:string,authorization?:AbortSignal):Promise<SimilarityReview>{
    prune()
    const page=pages.get(pageId)
    if(!page || page.owner!==owner || page.key!==key)throw expired()
    if(search.externalGrant && (!authorization || page.authorization!==authorization || authorization.aborted))
      throw Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')
    const assertCurrent=()=>{
      d.assertAuthority()
      const serving=d.servingSpace()
      if(pages.get(pageId)!==page || page.expires<=Date.now())throw expired()
      if(!serving || !sameEncoder(page.space,serving))throw Error('RETRIEVAL_SPACE_CHANGED')
      if(page.example){
        const example=readAssets(d.database,[page.example.id])[0]
        if(!example || retrievalView(example)!==page.example.view)throw Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')
      }
    }
    assertCurrent()
    if(!d.admission)throw Error('RETRIEVAL_REVIEW_BUDGET')
    const requestKey=owner+':'+requestId
    if(d.controllers.size>=4 || d.controllers.has(requestKey))throw Error('RETRIEVAL_QUERY_BUSY')
    const controller=new AbortController(),signal=controller.signal
    const revoke=()=>controller.abort(Error('RETRIEVAL_QUERY_IMAGE_EXPIRED'))
    authorization?.addEventListener('abort',revoke,{once:true})
    const deadline=setTimeout(()=>controller.abort(Error('RETRIEVAL_REVIEW_BUDGET')),5000)
    d.controllers.set(requestKey,controller)
    let permit:{release():void}|undefined
    try{
      permit=await d.admission.reserveLocalWork('index',8*1024**2,signal)
      signal.throwIfAborted()
      assertCurrent()
      const ids=page.rows.map(row=>row.id)
      if(search.color){
        const colors=await d.filterColors?.(ids,search.color,signal,false)
        signal.throwIfAborted()
        assertCurrent()
        if(!colors || ids.some(id=>!colors.has(id)))throw Error('RETRIEVAL_REVIEW_SOURCE_CHANGED')
      }
      const members=searchFolderMembers(d.database,search,ids)
      const sources=new Map(readAssets(d.database,ids).map(asset=>[asset.id,asset]))
      const read=d.canonical.prepare('SELECT vector FROM vectors WHERE space=? AND id=? AND view=?').pluck()
      const vectors:ReviewedVector[]=[]
      const space=page.space.spaceId
      for(const {id,view,semantic} of page.rows){
        const asset=sources.get(id)
        if(!asset || !members.has(id) || retrievalView(asset)!==view ||
            !projectAssetDiscovery({...search,assets:[asset],query:semantic?'':search.query}).matches.length)throw Error('RETRIEVAL_REVIEW_SOURCE_CHANGED')
        const bytes=read.get(space,id,view) as Buffer|undefined
        if(bytes)vectors.push({id,space,view,vector:decodeVector(bytes)})
      }
      const {related,group}=retrievalEncoder(page.space.imageRecipe)
      return {spaceId:space,related,group,compared:vectors.length,...comparePage(vectors,{related,group})}
    }catch(error){
      if(signal.aborted)throw signal.reason instanceof Error && signal.reason.message.startsWith('RETRIEVAL_')
        ?signal.reason:Error('RETRIEVAL_CANCELLED')
      throw error
    }finally{
      clearTimeout(deadline)
      authorization?.removeEventListener('abort',revoke)
      d.controllers.delete(requestKey)
      permit?.release()
    }
  }
  return {remember,review,clear:()=>pages.clear(),revoke(owner:string){
    for(const [id,page] of pages)if(page.owner===owner)pages.delete(id)
  }}
}
