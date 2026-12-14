import {
  createDiscoveryScorer, projectAssetDiscovery, type AssetDiscoveryAssetLike
} from '../../src/shared/workflows/asset-discovery.workflow'
import { cosine, insertCandidate, reciprocalRank, type ReviewedVector } from '../../src/main/retrieval-workspace/ranking'
import { validateRetrievalVectors } from '../../src/main/retrieval-workspace/vector-storage'

type Omission=Parameters<typeof createDiscoveryScorer>[1]
export interface ImageCase {
  assets:readonly (AssetDiscoveryAssetLike & {view:string;createdAt:string})[]
  // A frozen intersection of current library access, folder membership and measured colour.
  permitted:ReadonlySet<string>
  request:Parameters<typeof createDiscoveryScorer>[0] & {mode:'image'|'hybrid'|'semantic'}
  images:readonly ReviewedVector[]
  encoded:Pick<ReviewedVector,'space'|'vector'>
}

export function rankSearch(input:ImageCase, omit?:Omission) {
  const {assets,permitted,request,images,encoded}=input
  const inScope=createDiscoveryScorer({...request,query:''})
  const score=createDiscoveryScorer(request,omit)
  const all=new Map(assets.map(a=>[a.id,a]))
  const eligible=assets.filter(a=>permitted.has(a.id)&&inScope(a)!==null)
  const members=new Set(eligible.map(a=>a.id))
  if (!encoded.space || assets.length!==all.size || assets.some(a=>!a.id || !a.view) ||
      [...permitted].some(id=>!all.has(id))) throw Error('INVALID_VIEW')
  const exact=new Set<string>()
  const lexical=request.mode!=='hybrid'?[]:eligible.flatMap(asset=>{
    const value=score(asset)
    if(value===null)return []
    const hit=projectAssetDiscovery({...request,assets:[asset]}).matches[0]
    if(!hit)throw Error('MISSING_EVIDENCE')
    if(hit.explanation?.evidence.some(e=>e.match==='exact'))exact.add(asset.id)
    return [{id:asset.id,created:asset.createdAt,value}]
  }).sort((a,b)=>b.value-a.value||compare(b.created,a.created)||compare(a.id,b.id)).map(a=>a.id)
  const candidates:{id:string;similarity:number}[]=[]
  const seen=new Set<string>()
  validateRetrievalVectors([encoded.vector],1)
  for(const {id,view,space,vector} of images) {
    if(space!==encoded.space || all.get(id)?.view!==view || seen.has(id))throw Error('STALE_VECTOR')
    seen.add(id)
    if(!members.has(id))continue
    validateRetrievalVectors([vector],1)
    insertCandidate(candidates,{id,similarity:cosine(encoded.vector,vector)})
  }
  const semantic=candidates.map(row=>row.id)
  const scores=new Map<string,number>()
  for(const lane of [lexical,semantic])lane.forEach((id,i)=>scores.set(id,(scores.get(id)??0)+reciprocalRank(i+1)))
  const ordered=[...scores].sort(([a,x],[b,y])=>y-x||compare(a,b)).map(([id])=>({id,view:all.get(id)!.view,exact:exact.has(id)}))
  return {lexical,semantic,ordered,missing:eligible.filter(a=>!seen.has(a.id)).length,eligible:members}
}

function compare(a:string,b:string){return Buffer.compare(Buffer.from(a),Buffer.from(b))}
export function compareExact(before:string[], after:string[], exact:string[]) {
  return exact.every(id=>before.includes(id)&&after.includes(id)&&after.indexOf(id)<=before.indexOf(id))
}

export type Stratum='zh'|'en'|'mixed'|'image'
export interface Judgement {id:string;relevant:boolean;usable:boolean;group:string;near:string}
export type Reviews=[readonly Judgement[],readonly Judgement[]]
function rateScreen(ids:string[],reviews:Reviews) {
  const [a,b]=reviews.map(rows=>new Map(rows.map(item=>[item.id,item])))
  if(a.size!==reviews[0].length||b.size!==reviews[1].length)throw Error('DUPLICATE_REVIEW')
  const groups=new Set<string>(),families=new Set<string>()
  let usable=0,unrelated=0,disagreements=0,missingFamily=false,missingRelevance=false
  for(const id of ids) {
    const x=a.get(id),y=b.get(id)
    if(!x || !y || !x.near || !y.near || (x.relevant&&!x.group) || (y.relevant&&!y.group))throw Error('MISSING_REVIEW')
    if(x.group!==y.group || x.near!==y.near || x.relevant!==y.relevant || x.usable!==y.usable)disagreements++
    if(x.relevant!==y.relevant)missingRelevance=true
    else if(!x.relevant)unrelated++
    else {
      if(x.group===y.group)groups.add(x.group)
      if(x.usable&&y.usable)usable++
    }
    if(x.near===y.near)families.add(x.near)
    else missingFamily=true
  }
  return {groups:groups.size,usable,unrelated:missingRelevance?null:unrelated,disagreements,
    near:!ids.length||missingFamily?null:(ids.length-families.size)/ids.length}
}
export function gradeRanking(stratum:Stratum,ids:string[],targets:string[],reviews?:Reviews,failed=false) {
  if(new Set(ids).size!==ids.length||new Set(targets).size!==targets.length)throw Error('DUPLICATE_RESULT')
  const ranks=targets.map(id=>ids.indexOf(id)+1)
  const hits=ranks.filter(Boolean)
  const screen=reviews&&!failed?rateScreen(ids.slice(0,12),reviews):null
  return {stratum,failed,targets:targets.length,
    recall:!targets.length?null:failed?0:hits.filter(r=>r<=10).length/targets.length,
    rank:!targets.length?null:!failed&&hits.length?Math.min(...hits):ids.length+1,
    groups:screen?.groups??null,usable:screen?.usable??null,near:screen?.near??null,
    disagreements:screen?.disagreements??null,unrelated:screen?.unrelated??null}
}

export const strata=['zh','en','mixed','image'] as const
type Grade=ReturnType<typeof gradeRanking>
function aggregate(all:Grade[]) {
  const valid=all.filter(g=>g.targets>0)
  const average=(key:'recall'|'rank'|'near'|'groups'|'usable'|'unrelated')=>!valid.length||valid.some(g=>g[key]===null)?
    null:valid.reduce((sum,g)=>sum+g[key]!,0)/valid.length
  return {total:all.length,invalid:all.length-valid.length,failed:all.filter(g=>g.failed).length,recall:average('recall'),
    rank:average('rank'),near:average('near'),groups:average('groups'),usable:average('usable'),unrelated:average('unrelated'),
    disputes:valid.some(g=>g.disagreements===null)?null:valid.reduce((n,g)=>n+g.disagreements!,0)}
}
export function summarize(grades:Grade[]) {
  const by=Object.fromEntries(strata.map(key=>[key,aggregate(grades.filter(g=>g.stratum===key))])) as Record<Stratum,ReturnType<typeof aggregate>>
  const values=strata.flatMap(key=>by[key].recall??[])
  return {...by,all:aggregate(grades),worstRecall:values.length?Math.min(...values):null}
}

export function checkSeries(tasks:readonly {id:string;series:string;split:'tune'|'holdout';views:readonly string[]}[]) {
  const splits=new Map<string,string>(),ids=new Set<string>()
  for(const task of tasks) {
    if(!task.id || !task.series || ids.has(task.id) || !task.views.length)throw Error('INVALID_SERIES')
    ids.add(task.id)
    for(const key of ['series/'+task.series,...task.views.map(v=>'view/'+v)]) {
      if(splits.has(key)&&splits.get(key)!==task.split)throw Error('SPLIT_LEAK')
      splits.set(key,task.split)
    }
  }
}
