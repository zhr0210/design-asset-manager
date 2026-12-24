import {test} from 'node:test'
import assert from 'node:assert/strict'
import {holdCanvasSession,readCanvasSession,clearCanvasSession} from '../src/renderer/components/library/canvas/canvas-session'
import {useLibraryViewStore} from '../src/renderer/stores/library-view.store'
await test('same verified scope returns folder/filter/viewport context while different session and close clear it',()=>{
 const scope='["fixture-library","session-1"]';useLibraryViewStore.getState().setScope(scope)
 const value={history:[{destination:'all' as const},{destination:'folders' as const,folder:'folder-1'}],cursor:1,density:300,quick:['untagged'],category:'图片',scrollTop:234}
 holdCanvasSession(scope,value);assert.deepEqual(readCanvasSession(scope),value)
 const copy=readCanvasSession(scope)!;copy.quick.push('changed');assert.deepEqual(readCanvasSession(scope),value)
 assert.equal(readCanvasSession('["fixture-library","session-2"]'),null)
 useLibraryViewStore.getState().setScope(null);assert.equal(readCanvasSession(scope),null)
 holdCanvasSession('unopened',value);assert.equal(readCanvasSession('unopened'),null);clearCanvasSession()
})

await test('history retains a paused external example at every location without retaining the grant',()=>{
 const scope='["fixture-library","session"]'
 const bookmark={query:'',site:'',tags:[],options:{mode:'lexical' as const,example:{grant:'query-file:ephemeral'}},quick:[],category:'',order:[],inspect:false,neighborIds:[],scrollTop:0,depth:1,at:0}
 const value={history:[{destination:'all' as const,bookmark},{destination:'folders' as const,folder:'f',bookmark}],cursor:1,density:200,quick:[],category:'',scrollTop:0}
 holdCanvasSession(scope,value)
 const saved=readCanvasSession(scope)!
 assert.deepEqual(saved.history.map(entry=>entry.bookmark?.options.example),[{},{}])
 assert.equal(bookmark.options.example.grant,'query-file:ephemeral')
 clearCanvasSession()
})
