import assert from 'node:assert/strict'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {StaticRouter} from 'react-router-dom/server.js'
Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},configurable:true})
Object.defineProperty(globalThis,'window',{value:{document:{documentElement:{classList:{add:()=>{},remove:()=>{}}}}},configurable:true})
const {LibraryCanvas}=await import('../src/renderer/components/library/canvas/LibraryCanvas')
import {rangeOf} from '../src/renderer/components/library/canvas/selection'
import {controlledPreview} from '../src/renderer/components/library/canvas/LibraryMedia'
import type{Asset}from'../src/renderer/stores/asset.store'
const noop=()=>{};const base:any={scope:'test',authority:{state:'ready',identity:'lib',generation:'gen'},assets:[],matches:[],tags:[],selected:null,pick:noop,openFocus:noop,query:'',setQuery:noop,tagQueries:[],addTag:noop,removeTag:noop,clearFilters:noop,bulkIds:[],toggleBulk:noop,clearBulk:noop,bulkAction:noop,status:'ready',error:null,loaded:true,retry:async()=>{},controls:null,details:null,work:null,workMode:false,showWork:noop,showAll:noop,register:noop}
const render=(patch:any)=>renderToStaticMarkup(<StaticRouter location="/library"><LibraryCanvas {...base} {...patch}/></StaticRouter>)
assert.match(render({loaded:false,status:'loading'}),/正在读取素材列表/)
assert.doesNotMatch(render({loaded:false,status:'loading'}),/素材库还没有内容/)
assert.match(render({loaded:false,status:'error',error:'无法读取'}),/素材库加载失败/)
assert.match(render({}),/素材库还没有内容/)
assert.match(render({tagQueries:['tag:missing']}),/没有找到匹配素材/)
assert.match(render({query:'pending query',searchBusy:true}),/正在读取素材列表/)
assert.doesNotMatch(render({query:'pending query',searchBusy:true}),/没有找到匹配素材|素材库还没有内容/)
assert.doesNotMatch(render({tagQueries:['tag:missing']}),/素材库还没有内容/)
assert.doesNotMatch(render({status:'loading'}),/素材库还没有内容/)
assert.match(render({status:'error'}),/暂时无法确认素材列表/)
const asset={id:'asset',title:'fixture',tags:[],fileType:'png',sourceSiteName:'Local File',fileUrl:'dam-preview://preview/library/generation/asset'} as Asset
const retained=render({assets:[asset],matches:[{asset,explanation:null}],status:'error'})
assert.match(retained,/刷新失败，保留已载入素材/);assert.match(retained,/data-asset-id="asset"/)
assert.match(render({assets:[asset],matches:[{asset,explanation:null}],searchBusy:true}),/data-asset-id="asset"/,'An ongoing query retains already displayed results')
assert.equal(controlledPreview(asset),asset.fileUrl)
for(const src of ['file:///private/source.png','https://example.invalid/image.png','data:image/png;base64,AAAA','local-file:///source.png'])assert.equal(controlledPreview({...asset,fileUrl:src}),'')
assert.doesNotMatch(render({authority:{state:'closed',identity:null,generation:null},assets:[asset],matches:[{asset,explanation:null}]}),/data-asset-id="asset"/)
const retrieval=render({searchControl:<div>fixture-retrieval-controls</div>,searchStatus:<p role="status">fixture-live-query</p>,searchMethodLabel:'画面含义'})
assert.ok(retrieval.indexOf('fixture-retrieval-controls')>retrieval.indexOf('class="bottom-dock"'),'Retrieval controls belong to the bottom search region')
assert.match(retrieval,/hidden=""[^>]*>.*fixture-retrieval-controls/,'Maintenance is mounted but collapsed initially')
assert.ok(retrieval.indexOf('fixture-live-query')>retrieval.indexOf('class="bottom-dock"'),'Query feedback stays with the live search')
console.log('Library Canvas: loading/empty/no-match/error/retained/closed states and preview source restrictions passed')
assert.deepEqual(rangeOf(['a','b','c','d'],'d','b'),['b','c','d'],'a range follows the shown order in either direction')
assert.deepEqual(rangeOf(['a','b','c'],'gone','b'),['b'],'a start that is no longer shown selects only the target')
assert.deepEqual(rangeOf(['a','b'],null,'a'),['a'])
