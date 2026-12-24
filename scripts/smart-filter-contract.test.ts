import assert from 'node:assert/strict'
import {validateSmartCriteria,validateSmartWrite,validateSmartRead} from '../src/shared/contracts/smart-filter.contract'
import {currentCriteria,filterLocation} from '../src/renderer/components/library/canvas/smart-filter-view'
import type {Asset} from '../src/renderer/stores/asset.store'
import type {RetrievalCoverage} from '../src/shared/contracts/retrieval-workspace.contract'

const lexical={mode:'lexical' as const,query:'潮汐 July',tagScope:'confirmed-only' as const,sort:'relevance' as const}
const scoped={...lexical,folderId:'folder:one',tagQueries:['tag:七月'],sourceSiteId:'local-file-copy',mediaType:'image' as const,
 color:{hex:'#118b9a',minimumPercentage:15,tolerance:12},fields:['name','description'] as const,sort:'oldest' as const}
const aiScoped={...lexical,aiFolderId:'ai:tag:poster',tagScope:'includes-pending' as const,fields:['ai-tags'] as const,untagged:true,unclassified:true}
const spaceId='a'.repeat(64), image={...lexical,query:'',mode:'image' as const,spaceId,imageAssetId:'asset:one',imageRevision:'revision:1'}
for(const value of [lexical,scoped,aiScoped,image,{...lexical,mode:'semantic' as const,spaceId},{...lexical,mode:'hybrid' as const,spaceId}]){
 assert.deepEqual(validateSmartCriteria(value),value)
}
for(const extra of [{externalGrant:'query-file:secret'},{imageAssetId:'asset:1'},{filePath:'local'},{example:{}},{cursor:'page'},
 {queryId:'query:1'},{retainSnapshot:true},{score:.5},{limit:10},{results:[]},{fields:['new-field']},{fields:['ai-tags']},
 {folderId:'folder:a',aiFolderId:'ai:pending'},{mode:'semantic'},{mode:'semantic',spaceId,query:'   '},
 {mode:'hybrid',spaceId,query:'   '},{mode:'hybrid',spaceId,sort:'newest'},
 {spaceId},{mode:'image',spaceId,imageAssetId:'asset:one'},{mode:'image',spaceId,imageRevision:'revision:1'},
 {mode:'image',spaceId,imageAssetId:'asset:one',imageRevision:'rev/1'},
 {mode:'image',spaceId,imageAssetId:'asset:one',imageRevision:'revision:1',sort:'oldest'},
 {mode:'image',spaceId,imageAssetId:'asset:one',imageRevision:'revision:1',externalGrant:'query-file:secret'},
 {tagQueries:['ignored:scope']},{tagQueries:['tag:   ']}]){
 assert.throws(()=>validateSmartCriteria({...lexical,...extra}))
}
const scope={libraryIdentity:'library:A',generation:'generation:A'}
const request={...scope,sessionToken:'session:1',requestId:'request:1',allowUpgrade:true,
 command:{kind:'create' as const,name:'七月版',criteria:scoped}}
assert.deepEqual(validateSmartWrite(request),request)
assert.equal(validateSmartWrite({...request,command:{...request.command,name:'  七月版  '}}).command.kind,'create')
assert.equal((validateSmartWrite({...request,command:{...request.command,name:'  七月版  '}}).command as {name:string}).name,'七月版')
const saveReq={...request,command:{kind:'save' as const,id:'filter:1',expectedRevision:2,name:'七月版 · 修订',criteria:image}}
assert.deepEqual(validateSmartWrite(saveReq),saveReq)
const delReq={...request,command:{kind:'delete' as const,id:'filter:1',expectedRevision:2}}
assert.deepEqual(validateSmartWrite(delReq),delReq)
for(const changed of [{name:' '},{name:'a'.repeat(81)},{name:'bad\nname'},{expectedRevision:-1},{kind:'update'},
 {kind:'save',expectedRevision:1},{kind:'save',id:'filter:1',expectedRevision:0},{kind:'save',id:'filter:1',expectedRevision:1.5},
 {kind:'delete',id:'filter:1',expectedRevision:1,name:'extra'},{id:'bad id'},{criteria:{...image,grant:'outside'}}]){
 assert.throws(()=>validateSmartWrite({...request,command:{...request.command,...changed}}))
}
assert.throws(()=>validateSmartRead({...scope,criteria:scoped}))
assert.deepEqual(validateSmartRead({...scope,requestId:'request:1'}),{...scope,requestId:'request:1'})

// Renderer view helper: reject external example images, accept valid library asset references, refuse paused filters.
const readyCoverage:RetrievalCoverage={state:'ready',spaceId,selectedSpaceId:spaceId,indexed:2,total:2,indexGeneration:'gen:1',error:null,jobs:[]}
const assets=new Map<string,Asset>([['asset:one',{id:'asset:one',revision:'revision:1',title:'Blue poster',fileName:'blue.png',fileType:'PNG'} as Asset]])
for(const external of [{grant:'query-file:11111111-1111-4111-8111-111111111111'},{assetId:'asset:one',grant:'query-file:11111111-1111-4111-8111-111111111111'},{}]){
 assert.throws(()=>currentCriteria('','',[],{mode:'lexical',example:external},assets,readyCoverage),/外部例图不能保存/)
}
const libraryImage=currentCriteria('','local-file-copy',['tag:七月'],{mode:'lexical',example:{assetId:'asset:one'},mediaType:'image'},assets,readyCoverage)
assert.deepEqual(libraryImage,{query:'',mode:'image',tagScope:'includes-pending',sort:'relevance',
 tagQueries:['tag:七月'],sourceSiteId:'local-file-copy',mediaType:'image',spaceId,imageAssetId:'asset:one',imageRevision:'revision:1'})
assert.throws(()=>currentCriteria('','',[],{mode:'lexical',example:{assetId:'asset:missing'}},assets,readyCoverage),/版本/)
assert.throws(()=>currentCriteria('','',[],{mode:'lexical',example:{assetId:'asset:one'}},assets,{...readyCoverage,selectedSpaceId:'b'.repeat(64)}),/空间/)
assert.throws(()=>currentCriteria('   ','',[],{mode:'semantic'},assets,readyCoverage),/语义查询/)
assert.throws(()=>filterLocation({id:'filter:paused',name:'已暂停',revision:1,criteria:lexical,problem:'原文件夹已不存在'}),/原文件夹/)
assert.throws(()=>filterLocation({id:'filter:future',name:'未知版本',revision:1,criteria:null,problem:'当前版本无法解释此筛选'}),/无法解释/)
const loc=filterLocation({id:'filter:img',name:'库内例图筛选',revision:3,criteria:{...libraryImage,folderId:'folder:one',untagged:true,tagScope:'includes-pending'}})
assert.equal(loc.destination,'folders')
assert.equal(loc.folder,'folder:one')
assert.deepEqual(loc.bookmark?.options.example,{assetId:'asset:one'})
assert.deepEqual(loc.bookmark?.options.smartFilter,{id:'filter:img',revision:3,name:'库内例图筛选'})
assert.equal(loc.bookmark?.options.includePending,true)
assert.deepEqual(loc.bookmark?.quick,['untagged'])
assert.equal(loc.bookmark?.category,'图片')

assert.throws(()=>currentCriteria('','',[],{mode:'lexical',example:{assetId:'asset:one',revision:'obsolete'}},assets,readyCoverage),/版本/)
