import { cosine, type ReviewedVector } from '../../src/main/retrieval-workspace/ranking'
import { validateRetrievalVectors } from '../../src/main/retrieval-workspace/vector-storage'
import { SIMILARITY_LIMIT } from '../../src/shared/contracts/retrieval-workspace.contract'

interface Budget {signal?:AbortSignal;budgetMs?:number;maxBytes?:number}

// Experiment 08 only. The live list is immutable until blinded evaluation qualifies this ordering.
export function exploreOrder<T extends {id:string;view:string;exact:boolean}>(
  original:readonly T[], vectors:readonly ReviewedVector[], space:string, options:Budget={}
):{items:readonly T[];reason?:string} {
  const deadline=performance.now()+Math.min(20,options.budgetMs??20)
  const fallback=(reason:string)=>({items:original,reason})
  const check=()=>{
    options.signal?.throwIfAborted()
    return performance.now()<deadline
  }
  if (!check()) return fallback('time')
  const page=original.slice(0,SIMILARITY_LIMIT)
  if (page.length<2 || !space || vectors.length!==page.length) return fallback('coverage')
  if (!(page.length*(768*8+512)+16*original.length<=Math.min(8*1024**2,options.maxBytes??Infinity))) return fallback('memory')
  const byId=new Map(vectors.map(row=>[row.id,row]))
  if (byId.size!==page.length || new Set(page.map(row=>row.id)).size!==page.length) return fallback('duplicate')
  const rows=page.map(row=>byId.get(row.id))
  if (rows.some((row,i)=>!row || row.space!==space || !row.view || row.view!==page[i].view)) return fallback('view')
  let prepared:number[][]
  try { prepared=validateRetrievalVectors(rows.map(row=>row?.vector),page.length) }
  catch { return fallback('vector') }
  const order=[...page], remaining=new Set(page.map((_,i)=>i).filter(i=>!page[i].exact))
  const maxCosine=page.map(()=>-Infinity)
  const first=Math.min(12,page.length)
  for (let slot=0;slot<first;slot++) {
    if (!check()) return fallback('time')
    let best=slot
    if (!page[slot].exact) {
      let score=-Infinity
      for (const i of remaining) {
        const value=.7*(1-i/(page.length-1))-.3*(slot===0?0:maxCosine[i])
        if (value>score) {score=value;best=i}
      }
      remaining.delete(best)
    }
    order[slot]=page[best]
    for (const i of remaining) maxCosine[i]=Math.max(maxCosine[i],cosine(prepared[i],prepared[best]))
  }
  const tail=remaining.values()
  for (let i=first;i<page.length;i++) if (!page[i].exact) order[i]=page[tail.next().value!]
  const items=order.concat(original.slice(page.length))
  return check()?{items}:fallback('time')
}
