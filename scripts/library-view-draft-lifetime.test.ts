import assert from 'node:assert/strict'
import { test } from 'node:test'
import {useLibraryViewStore as view} from '../src/renderer/stores/library-view.store'
import {completeDescriptionDraft, normalizeDescriptionDraft} from '../src/shared/workflows/asset-description-draft.workflow'
import {canStartOnClick} from '../src/shared/contracts/inference-host.contract'
import {reviewDestination} from '../src/main/ai-gateway/backend-binding'

await test('recovered descriptions and prompts stay scoped across a refresh and clear on close',()=>{
  const scope=JSON.stringify(['library','generation'])
  view.getState().setScope(scope)
  const descriptionDraft={value:'mine',baseCaption:'original'}
  view.getState().acceptDrafts('a',{promptDraft:'idea',descriptionDraft})
  view.getState().setScope(scope)
  assert.equal(view.getState().prompts.a,'idea')
  assert.deepEqual(normalizeDescriptionDraft(view.getState().descriptions.a,'someone else'),descriptionDraft)
  assert.deepEqual(completeDescriptionDraft(descriptionDraft,'submitted','original'),{value:'mine',baseCaption:'submitted'})
  assert.deepEqual(completeDescriptionDraft(descriptionDraft,'submitted','stale'),descriptionDraft)
  view.getState().setScope(null)
  assert.deepEqual(view.getState().prompts,{})
  assert.deepEqual(view.getState().descriptions,{})
})

await test('only a local backend or the configured inference host skips the send prompt',()=>{
  const backend={id:'dam-inference-host',name:'推理主机',baseUrl:'https://example.invalid',processingLocation:'own-host'} as const
  const allowed=(value:object)=>canStartOnClick({destination:reviewDestination(value as any),requiresUpgrade:false})
  assert.ok(allowed(backend))
  assert.ok(allowed({...backend,baseUrl:'http://127.0.0.1:1234',processingLocation:'local-service'}))
  assert.equal(allowed({...backend,processingLocation:'external-service'}),false)
  assert.equal(allowed({...backend,processingLocation:'external-service',baseUrl:'http://localhost:1234'}),false)
  assert.throws(()=>allowed({...backend,id:'other'}))
  assert.equal(canStartOnClick({destination:'own-host',requiresUpgrade:true}),false)
  assert.equal(canStartOnClick({destination:undefined as any,requiresUpgrade:false}),false)
})
