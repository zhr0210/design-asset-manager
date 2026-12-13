import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createWorkspaceDrafts} from '../src/main/local-host/workspace-drafts'
import {xmpUsage,exifUsage} from '../src/main/library-lifecycle/usage-evidence'
import {usageAlerts,startUsageDraft,mergeUsageDraft} from '../src/renderer/components/library/canvas/usage-review'
import {type UsageSnapshot,validateUsageDraft,validateUsageRead,validateUsageSave} from '../src/shared/contracts/asset-usage.contract'

const entry={author:'Alice',source:'码头',version:'七月',terms:'仅限样稿',basis:'确认书',checked:true,expiresOn:'2026-07-15'}
const identity={libraryIdentity:'library:one',generation:'generation:one'}
const sourceGeneration='sha256:'+'c'.repeat(64)
const view:UsageSnapshot={assetId:'asset:1',assetRevision:'rev:2',revision:4,sourceGeneration,sessionToken:'session:1',
  schemaVersion:18,entry,evidence:{checked:true,exif:{author:'Alice'}},
  recordedFor:{assetRevision:'rev:2',sourceGeneration,updatedAt:'2026-07-01T12:00:00Z'}}

test('author and copyright only, inline and offset strings in either byte order',()=>{
  for(const order of ['MM','II'] as const){
    const f=Buffer.alloc(45)
    const short=(offset:number,value:number)=>order==='MM'?f.writeUInt16BE(value,offset):f.writeUInt16LE(value,offset)
    const word=(offset:number,value:number)=>order==='MM'?f.writeUInt32BE(value,offset):f.writeUInt32LE(value,offset)
    f.write(order)
    short(2,42);word(4,8);short(8,2)
    short(10,0x13b);short(12,2);word(14,4);f.write('ABC',18)
    short(22,0x8298);short(24,2);word(26,6);word(30,38);f.write('RIGHT',38)
    assert.deepEqual(exifUsage(f),{author:'ABC',copyright:'RIGHT'})
    word(30,99)
    assert.throws(()=>exifUsage(f))
    assert.throws(()=>exifUsage(f.subarray(0,8)))
  }
})

test('use namespace, preserve declared terms, ignore unrelated and malformed embedded data',()=>{
  const wrap=(v:string)=>Buffer.from('<r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><r:Description xmlns:d="http://purl.org/dc/elements/1.1/" xmlns:c="urn:other">'+v+'</r:Description></r:RDF>')
  assert.deepEqual(xmpUsage(wrap('<d:creator>A &amp; B</d:creator><c:creator>do not use</c:creator><d:rights>未许可</d:rights>')),{author:'A & B',copyright:'未许可'})
  assert.throws(()=>xmpUsage(wrap('<d:source><c:link>unrelated</c:link></d:source>')))
  assert.throws(()=>xmpUsage(wrap('<d:creator>broken')))
  assert.throws(()=>xmpUsage(wrap('<d:source>file:///Users/example/Documents/private</d:source>')))
  assert.throws(()=>xmpUsage(wrap('<d:source>https://example.invalid/a?query=personal</d:source>')))
  assert.throws(()=>xmpUsage(Buffer.alloc(257*1024)))
})

test('do not promote a file declaration or an old manual check to the current input',()=>{
  const end=new Date(2026,6,15,23,59,59),next=new Date(2026,6,16)
  assert.deepEqual(usageAlerts(view,end),[])
  assert.match(usageAlerts(view,next).join(' '),/过期/)
  assert.equal(startUsageDraft({...view,entry:null}).entry.author,'')
  const stale={...view,assetRevision:'rev:3'}
  assert.equal(startUsageDraft(stale).entry.checked,false)
  assert.match(usageAlerts(stale,end).join(' '),/旧版本/)
  assert.match(usageAlerts({...view,evidence:{checked:true,xmp:{terms:'全球'}}},end).join(' '),/差异/)
  const draft=startUsageDraft(view)
  draft.entry.basis='我的确认书'
  const combined=mergeUsageDraft(draft,{...view,revision:5,entry:{...entry,author:'新署名',basis:'他们的确认书'}})
  assert.deepEqual(combined.overlapping,['核对依据'])
  assert.equal(combined.next.entry.author,'新署名')
  assert.equal(combined.next.entry.checked,false)
  assert.equal(combined.next.entry.basis,'我的确认书')
  assert.equal(combined.next.expectedRevision,5)
  assert.equal(view.entry?.basis,'确认书')
})

test('recovery retains the exact saved baseline and pending request without a library session or file metadata',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'usage-draft-'))
  try{
    const setup={directory,current:()=>({identity:identity.libraryIdentity,generation:identity.generation})}
    const drafts=createWorkspaceDrafts(setup)
    drafts.beginWriter('desktop:1','writer:1')
    const pending={...startUsageDraft(view),requestId:'usage:1'}
    const input={...identity,entityId:view.assetId,kind:'asset-usage' as const,value:pending,base:null,writerId:'writer:1',sequence:1}
    const saved=await drafts.put('desktop:1','desktop',input)
    await assert.rejects(drafts.put('desktop:1','desktop',{...input,sequence:2,value:{...pending,evidence:view.evidence}}))
    drafts.release('desktop:1')
    const restored=createWorkspaceDrafts(setup)
    restored.beginWriter('browser:2','writer:2')
    const recovered=await restored.recover('browser:2',{id:saved.id,writerId:'writer:2',sequence:1})
    assert.deepEqual(validateUsageDraft(recovered.value),pending)
    assert.throws(()=>validateUsageRead({...identity,assetId:view.assetId,assetRevision:view.assetRevision,file:'/tmp/x'}))
    assert.throws(()=>validateUsageSave({...identity,assetId:view.assetId,...pending,sessionToken:view.sessionToken,allowUpgrade:true}))
  }finally{await fs.rm(directory,{recursive:true,force:true})}
})
