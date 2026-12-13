import assert from 'node:assert/strict'
import test from 'node:test'
import type {WorkMediaSnapshot} from '../src/shared/contracts/work-media.contract'
import {adoptVideo,keepDraft,resolveDifference,savedVideo} from '../src/renderer/components/library/canvas/work-media-draft'

const scope={libraryIdentity:'library',generation:'generation',assetId:'clip',setId:'set'}
const snapshot=(ids:string[],revision=1):WorkMediaSnapshot=>({
  assetId:'clip',schemaVersion:17,setRevision:2,sessionToken:'test-session',revision,sourceGeneration:'v1',
  positionTicks:100,selectedFrameId:'a',durationTicks:10_000_000,sourceUrl:'',
  frames:ids.map((id,position)=>({
    id,requestId:'req-'+id,position,assetId:'clip',sourceGeneration:'v1',note:id,requestedTicks:100,actualTicks:100,
    timeBase:10_000_000,pngSha256:'0'.repeat(64),createdAt:'2026-12-01',method:'fixture',transform:'none'
  }))
})
test('new remote frames retain their slots when the original order is disputed',()=>{
  const held=savedVideo(scope,snapshot(['a','b','c']))
  const [a,b,c]=held.value.frames
  held.value={...held.value,frames:[b,c,a],positionTicks:300,sourceUrl:'https://local.invalid/',selectedFrameId:'b'}
  const remote=snapshot(['c','new','b','a'],2)
  remote.frames[2].note='updated'
  remote.positionTicks=200
  remote.sourceUrl='https://remote.invalid/'
  remote.selectedFrameId='c'
  const merged=adoptVideo(scope,held,remote)
  assert.deepEqual(merged.base.differences?.map(d=>d.kind).sort(),['order','positionTicks','selectedFrameId','sourceUrl'])
  const current=merged.base.differences!.reduce((draft,item)=>resolveDifference(draft,item,false),merged)
  assert.equal(keepDraft(current),false)
  const mine=merged.base.differences!.reduce((draft,item)=>resolveDifference(draft,item,true),merged)
  assert.deepEqual(mine.value.frames.map(f=>f.id),['b','new','c','a'])
  assert.equal(mine.value.frames[0].note,'updated')
  assert.equal(mine.value.positionTicks,300)
  assert.equal(mine.value.sourceUrl,'https://local.invalid/')
  assert.equal(mine.value.selectedFrameId,'b')
  assert.equal(keepDraft(mine),true)
  assert.deepEqual(merged.base.value.frames.map(f=>f.id),['c','new','b','a'])
})

test('deleted edits survive subsequent updates and the deleted selection stays suspended',()=>{
  const held=savedVideo(scope,snapshot(['a','b']))
  held.value={...held.value,frames:[{id:'a',note:'unmerged'},held.value.frames[1]]}
  const remote={...snapshot(['b'],2),selectedFrameId:null}
  const first=adoptVideo(scope,held,remote)
  const next=adoptVideo(scope,first,{...remote,revision:3})
  assert.deepEqual(next.base.orphaned,[{id:'a',note:'unmerged'}])
  assert.equal(next.base.missingSelection,true)
  assert.equal(next.value.selectedFrameId,null)
  assert.equal(keepDraft(next),true)
})
