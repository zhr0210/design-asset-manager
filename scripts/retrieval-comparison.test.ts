import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createDiscoveryScorer} from '../src/shared/workflows/asset-discovery.workflow'
import { rankSearch, gradeRanking, summarize, checkSeries, compareExact, type ImageCase } from './test-support/retrieval-comparison'

const vec=(x:number)=>[x,Math.sqrt(1-x*x),...Array(766).fill(0)]
const basis=(id:string)=>({id,view:id+'r1',createdAt:'2026-12-01'})
const assets=[
  {...basis('first'),title:'word sunset art',sourceSiteId:'ok'},
  {...basis('second'),title:'sunset art',sourceSiteId:'ok'},
  {...basis('alias'),title:'风景',tagAliases:['sunset art'],sourceSiteId:'ok'},
  {...basis('outside'),title:'sunset art',sourceSiteId:'ok'},
  {...basis('excluded'),title:'sunset art',sourceSiteId:'no'}
]
const sample:ImageCase={
  assets,permitted:new Set(['first','second','alias','excluded']),
  request:{query:'sunset art',mode:'hybrid',sourceSiteId:'ok',tagScope:'confirmed-only'},
  images:assets.filter(a=>a.id!=='alias').map(({id,view},i)=>({id,view,space:'one',vector:vec(i===0?.3:i===1?.5:1)})),
  encoded:{space:'one',vector:vec(1)}
}
test('hard scope comes before top 200, fusion retains missing-vector aliases, comparison never mixes encoding spaces',()=>{
  const result=rankSearch(sample)
  assert.deepEqual(result.lexical,['second','first','alias'])
  assert.deepEqual(result.semantic,['second','first'])
  assert.deepEqual(result.ordered.map(item=>item.id),['second','first','alias'])
  assert.deepEqual(result.ordered.map(item=>item.exact),[true,false,true])
  const overflow=Array.from({length:251},(_,i)=>({...basis('x'+i),sourceSiteId:'no',title:'sunset'}))
  assert.deepEqual(rankSearch({...sample,assets:[...overflow,...assets],permitted:new Set([...sample.permitted,...overflow.map(a=>a.id)]),
    images:[...sample.images,...overflow.map(a=>({...a,space:'one',vector:vec(1)}))]}).semantic,result.semantic)
  for(const invalid of [{view:'changed'},{space:'two'},{vector:[1]}]){
    assert.throws(()=>rankSearch({...sample,images:[{...sample.images[0],...invalid}]}))
  }
  assert.throws(()=>rankSearch({...sample,encoded:{...sample.encoded,space:'two'}}))
  assert.throws(()=>rankSearch({...sample,images:[...sample.images,sample.images[1]]}))
  const image=rankSearch({...sample,request:{...sample.request,mode:'image'}})
  assert.deepEqual(image.lexical,[])
  assert.deepEqual(image.ordered.map(i=>i.id),image.semantic)
})
test('each ablation changes only one production ranking rule and never a membership decision',()=>{
  const r=sample.request
  const full=createDiscoveryScorer(r)
  for(const omit of ['phrase','field','boundary'] as const){
    const trial=createDiscoveryScorer(r,omit)
    for(const a of assets)assert.equal(trial(a)===null,full(a)===null)
    assert.equal(trial({...assets[1],title:'sunset'}),null)
    assert.ok(trial(assets[1])!<full(assets[1])!)
    const result=rankSearch(sample,omit)
    assert.deepEqual(result.semantic,['second','first'])
    assert.deepEqual([...result.lexical].sort(),['alias','first','second'])
  }
  assert.equal(createDiscoveryScorer(r,'boundary')(assets[1]),createDiscoveryScorer(r,'boundary')(assets[0]))
  assert.equal(createDiscoveryScorer(r,'field')(assets[1]),createDiscoveryScorer(r,'field')(assets[2]))
  assert.notEqual(createDiscoveryScorer(r,'phrase')(assets[1]),createDiscoveryScorer(r,'phrase')(assets[0]))
  assert.equal(full(assets[1]),150060)
  assert.ok(compareExact(['first','alias'],['alias','first'],['alias']))
  assert.ok(!compareExact(['first','alias'],['first'],['alias']))
})
test('the two judgements must agree, disagreement never adds a group, missing targets count, invalid tasks stay separate',()=>{
  const ids=Array.from({length:14},(_,i)=>'p'+i)
  const reviewed=ids.map((id,i)=>({id,group:i%3?'sky':'mountain',near:i<5?'series':id,relevant:i<8,usable:i<6}))
  const grade=gradeRanking('mixed',ids,['p1','p13'],[reviewed,reviewed])
  assert.equal(grade.recall,.5)
  assert.equal(grade.rank,2)
  assert.equal(grade.usable,6)
  assert.equal(grade.groups,2)
  assert.equal(grade.near,4/12)
  assert.equal(grade.unrelated,4)
  assert.equal(gradeRanking('en',ids,['not-hit']).rank,15)
  const disputed=gradeRanking('zh',ids,['p1'],[reviewed,reviewed.map(a=>a.group==='sky'?{...a,group:'other',near:'disputed'}:a)])
  assert.equal(disputed.groups,1)
  assert.ok(disputed.disagreements!>0)
  assert.equal(disputed.near,null,'disagreement cannot lower the near-duplicate rate')
  const summary=summarize([grade,disputed,gradeRanking('en',ids,['miss']),gradeRanking('mixed',[],[]),
    gradeRanking('mixed',[],['failure'],undefined,true)])
  assert.equal(summary.mixed.invalid,1)
  assert.equal(summary.mixed.failed,1)
  assert.equal(summary.mixed.recall,.25)
  assert.equal(summary.en.groups,null)
  assert.equal(summary.image.recall,null)
  assert.equal(summary.worstRecall,0)
})
test('the same series and the same view can never straddle tuning and holdout',()=>{
  const one={id:'a',series:'A',split:'tune' as const,views:['v1','v2']}
  const two={id:'b',series:'B',split:'holdout' as const,views:['v3']}
  checkSeries([one,two])
  for(const v of [{...two,series:'A'},{...two,views:['v2']},{...two,id:'a'}])
    assert.throws(()=>checkSeries([one,v]))
})

import {runComparison,nearestP95,type Task} from './test-support/retrieval-experiment'

test('baseline spread and counterbalanced pairs compare the same subjects without disclosing queries or vectors',()=>{
  const task:Task={id:'one',series:'poster',views:['source:1'],stratum:'mixed',split:'holdout',targets:['second'],input:sample}
  const runs=runComparison([task],'phrase')
  assert.deepEqual(runs.rounds.map(round=>round.order),['A','A','A','AB','BA','AB','BA','AB','BA'])
  assert.equal(runs.reference.mixed.recall,1)
  assert.equal(runs.variant.mixed.rank,1)
  assert.equal(runs.eligibleSeries.mixed,1)
  assert.equal(runs.enoughSeries,false)
  assert.equal(runs.rounds.flatMap(row=>row.measurements).length,15)
  assert.doesNotMatch(JSON.stringify(runs),/sunset|风景|alias|second|poster|source:1|vector/)
  assert.equal(nearestP95([...Array(20).keys()].reverse()),18)
  assert.throws(()=>nearestP95([0,-1]))
  assert.throws(()=>runComparison([{...task,targets:['outside']}],'boundary'))
  assert.throws(()=>runComparison([task],'encoder'))
  assert.throws(()=>runComparison([{...task,candidate:{images:sample.images,encoded:sample.encoded}}],'encoder'))
  const next={images:sample.images.map(row=>({...row,space:'two'})),encoded:{...sample.encoded,space:'two'}}
  assert.equal(runComparison([{...task,candidate:next}],'encoder').variant.mixed.rank,1)
  assert.throws(()=>runComparison([{...task,candidate:{...next,images:next.images.slice(1)}}],'encoder'))
  const exploration=runComparison([task],'explore')
  assert.equal(exploration.fallbacks.coverage,6)
  assert.equal(exploration.variant.mixed.groups,null)
})
