import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cosine, insertCandidate, reciprocalRank, comparePage } from '../src/main/retrieval-workspace/ranking'
import { exploreOrder } from './test-support/exploration-order'

const vec = (x:number, y=Math.sqrt(1-x*x)) => [x,y,...Array<number>(766).fill(0)]
const current = (id:string,x:number) => ({id, view:id, space:'s1', vector:vec(x)})
const hits = Array.from({length:247},(_,i)=>({id:String(i),view:String(i),exact:[2,7,20].includes(i)}))
const stored = hits.slice(0,80).map(({id},i)=>current(id,i===11 || i===12 ? 0 : 1))

test('cosine top 200 and v1 RRF preserve ties, lexical-only and aliases in both lanes',()=>{
  const candidates:{id:string,similarity:number}[]=[]
  const all=[...hits].reverse().map(({id},i)=>({id,similarity:cosine(vec(1),vec(i%5===0?.7:.8))}))
  for(const row of all)insertCandidate(candidates,row)
  assert.deepEqual(candidates,all.sort((a,b)=>b.similarity-a.similarity||(a.id<b.id?-1:1)).slice(0,200))
  assert.equal(reciprocalRank(1),1/61)
  assert.equal(reciprocalRank(199),1/259)
})
test('each recommendation refers to its actual nearest peer, and groups require similarity to their first item',()=>{
  const page=[current('a',1),current('b',.94),current('c',.76),current('d',-1)]
  const {recommendations,groups}=comparePage(page)
  assert.deepEqual(groups,[['a','b']])
  assert.deepEqual(recommendations.map(r=>[r.id,r.relatedId]),[['a','b'],['b','a'],['c','b']])
  assert.ok(recommendations.every(r=>r.similarity>=.65&&r.similarity<=1))
  assert.deepEqual(comparePage([]),{recommendations:[],groups:[]})
  assert.throws(()=>comparePage([...page,{...current('e',1),space:'s2'}]))
  assert.throws(()=>comparePage([...page,page[0]]))
  assert.throws(()=>comparePage([...page,{...current('e',1),vector:[1]}]))
})
test('one explicit exploration pins exact results even after the first screen, preserves membership and original fallback',()=>{
  const before=structuredClone(hits)
  const order=exploreOrder(hits,stored,'s1')
  assert.equal(order.reason,undefined)
  assert.equal(order.items[0],hits[0])
  assert.equal(order.items[1],hits[11])
  assert.deepEqual(hits,before)
  for(const i of [2,7,20])assert.equal(order.items[i],hits[i])
  assert.deepEqual(order.items.slice(80),hits.slice(80))
  for(const size of [1,7,12,20,60,80,100]){
    const loaded=Array.from({length:Math.ceil(hits.length/size)},(_,i)=>order.items.slice(i*size,i*size+size)).flat()
    assert.deepEqual(new Set(loaded),new Set(hits))
    assert.equal(loaded.length,hits.length)
    const remaining=loaded.slice(12).filter(item=>!item.exact)
    assert.deepEqual(remaining,hits.filter(item=>remaining.includes(item)))
  }
  assert.deepEqual(exploreOrder(hits,stored,'s1').items,order.items)
})
test('exploration cannot borrow stale views, short pages without vectors, invalid space/dimensions or time',()=>{
  for(const invalid of [{space:'s2'},{view:'previous'},{vector:vec(0,0)},{vector:[1]},{vector:vec(NaN)}]){
    const invalidVectors=[...stored.slice(0,-1),{...stored.at(-1)!,...invalid}]
    const result=exploreOrder(hits,invalidVectors,'s1')
    assert.equal(result.items,hits)
    assert.ok(result.reason)
  }
  assert.equal(exploreOrder(hits,stored.slice(1),'s1').items,hits)
  assert.equal(exploreOrder(hits,[...stored,stored[0]],'s1').items,hits)
  assert.equal(exploreOrder(hits,stored,'s1',{budgetMs:0}).items,hits)
  assert.equal(exploreOrder(hits,stored,'s1',{maxBytes:500}).items,hits)
  assert.equal(exploreOrder(hits,stored,'s1',{maxBytes:80*(768*8+512)}).items,hits)
  assert.throws(()=>exploreOrder(hits,stored,'s1',{signal:AbortSignal.abort()}),/abort/i)
})
