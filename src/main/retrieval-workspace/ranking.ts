import { validateRetrievalVectors } from './vector-storage'
import { SIMILARITY_LIMIT, retrievalEncoders, type SimilarityReview } from '../../shared/contracts/retrieval-workspace.contract'

export const cosine = (a:number[], b:number[]) => a.reduce((sum,v,i)=>sum+v*b[i],0)
export const reciprocalRank = (oneBasedRank:number) => 1/(60+oneBasedRank)

export function insertCandidate<T extends {id:string; similarity:number}>(candidates:T[], candidate:T) {
  let low=0, high=candidates.length
  while (low<high) {
    const mid=(low+high)>>>1, other=candidates[mid]
    if (other.similarity>candidate.similarity || other.similarity===candidate.similarity && other.id<candidate.id) low=mid+1
    else high=mid
  }
  if (low<200) {
    candidates.splice(low,0,candidate)
    if (candidates.length>200) candidates.pop()
  }
}

export interface ReviewedVector {id:string; view:string; space:string; vector:number[]}

export function comparePage(rows:readonly ReviewedVector[], limits:{related:number;group:number}=retrievalEncoders[0]): Pick<SimilarityReview,'groups'|'recommendations'> {
  if (rows.length>SIMILARITY_LIMIT || new Set(rows.map(r=>r.id)).size!==rows.length ||
      rows.some(r=>!r.view || !r.space || r.space!==rows[0].space)) throw Error('RETRIEVAL_REVIEW_EXPIRED')
  validateRetrievalVectors(rows.map(r=>r.vector),rows.length)
  const nearest = rows.map(()=>({index:-1,similarity:-Infinity}))
  const groups:string[][]=[], assigned=new Set<number>()
  for (const [i,a] of rows.entries()) {
    const group=[a.id]
    for (let j=i+1;j<rows.length;j++) {
      const similarity=Math.min(1,cosine(a.vector,rows[j].vector))
      if (similarity>nearest[i].similarity) nearest[i]={index:j,similarity}
      if (similarity>nearest[j].similarity) nearest[j]={index:i,similarity}
      // A chain of similar neighbours need not share the first image's composition.
      if (!assigned.has(i) && !assigned.has(j) && similarity>=limits.group) {
        group.push(rows[j].id)
        assigned.add(j)
      }
    }
    if (group.length>1) groups.push(group)
  }
  const recommendations=nearest.flatMap(({index,similarity},i)=>similarity>=limits.related
    ? [{id:rows[i].id,relatedId:rows[index].id,similarity}] : [])
  return {groups,recommendations}
}
