import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {createQueryFileGrants} from '../src/main/retrieval-workspace/query-file-grants'

await test('a trusted single query file is owner/session scoped, never imported, and retains its material through an in-flight revocation',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'dam-query-grant-')),file=path.join(root,'public-fixture.png')
  await sharp({create:{width:50,height:40,channels:3,background:'#7788aa'}}).png().toFile(file)
  const original=await fs.readFile(file),admission=createVisualAdmission({memory:()=>({free:8*1024**3,total:16*1024**3})});let generation='g-1'
  const scope={libraryIdentity:'library-1',generation:'g-1'}
  const grants=createQueryFileGrants({admission,select:async()=>file,current:()=>({state:'ready',identity:'library-1',generation})})
  try{
    const review=await grants.select('owner-a',scope);assert.ok(review)
    await assert.rejects(grants.use('owner-b',scope,review!.grant,async()=>{}),/EXPIRED/)
    let end!:()=>void,started!:()=>void;const entered=new Promise<void>(r=>{started=r}),gate=new Promise<void>(r=>{end=r})
    const operation=grants.use('owner-a',scope,review!.grant,async bytes=>{assert.deepEqual(Buffer.from(bytes),original);started();await gate})
    await entered;grants.revoke('owner-a')
    assert.equal(admission.inspect().materialBytes,original.length,'Revocation cannot falsely release a still-used buffer')
    end();await assert.rejects(operation,/EXPIRED/);assert.equal(admission.inspect().materialBytes,0)
    const second=await grants.select('owner-a',scope);generation='g-2'
    await assert.rejects(grants.use('owner-a',scope,second!.grant,async()=>{}),/EXPIRED/)
    assert.equal(admission.inspect().materialBytes,0)
    assert.deepEqual(await fs.readFile(file),original,'Choosing and searching never writes or imports the source')
  }finally{grants.clear();admission.invalidate();await fs.rm(root,{recursive:true,force:true})}
})

const scope={libraryIdentity:'library:example',generation:'generation-1'}
async function withGrantPicker(run:(grants:ReturnType<typeof createQueryFileGrants>,fixture:{
  admission:ReturnType<typeof createVisualAdmission>,file:string,setPick:(next:()=>Promise<string|null>)=>void
})=>Promise<void>){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'dam-query-picker-'))
  const file=path.join(root,'single-owned-sample.png')
  const admission=createVisualAdmission({memory:()=>({free:8*1024**3,total:16*1024**3})})
  let pick:()=>Promise<string|null>=async()=>file
  const grants=createQueryFileGrants({admission,select:()=>pick(),current:()=>({state:'ready',identity:scope.libraryIdentity,generation:scope.generation})})
  try{
    await sharp({create:{width:12,height:10,channels:3,background:'#08bb99'}}).png().toFile(file)
    await run(grants,{admission,file,setPick:next=>{pick=next}})
  }finally{
    grants.clear();admission.invalidate()
    await fs.rm(root,{recursive:true,force:true})
  }
}

for(const reason of ['owner','library','replacement'] as const)
await test('an open native picker cannot retain material after '+reason+' invalidation',async()=>{
  await withGrantPicker(async(grants,{admission,file,setPick})=>{
    let finish!:(path:string)=>void
    setPick(()=>new Promise(resolve=>{finish=resolve}))
    const obsolete=grants.select('a',scope)
    if(reason==='owner')grants.revoke('a')
    if(reason==='library')grants.clear()
    if(reason==='replacement'){
      setPick(async()=>file)
      const pick=await grants.select('a',scope)
      assert.ok(pick)
      grants.release('a',pick.grant)
    }
    finish(file)
    await assert.rejects(obsolete,/RETRIEVAL_QUERY_IMAGE_EXPIRED/)
    assert.equal(admission.inspect().materialBytes,0)
  })
})

await test('a canceled picker keeps the previous grant, a confirmed replacement expires that owner’s grant only',async()=>{
  await withGrantPicker(async(grants,{file,setPick,admission})=>{
    const a=await grants.select('a',scope),b=await grants.select('b',scope)
    assert.ok(a&&b)
    setPick(async()=>null)
    assert.equal(await grants.select('a',scope),null)
    const length=async(bytes:Uint8Array)=>bytes.length
    assert.equal(await grants.use('a',scope,a.grant,length),a.bytes)
    setPick(async()=>file)
    const replacement=await grants.select('a',scope)
    assert.ok(replacement)
    await assert.rejects(grants.use('a',scope,a.grant,length),/EXPIRED/)
    assert.equal(await grants.use('b',scope,b.grant,length),b.bytes)
    assert.equal(await grants.use('a',scope,replacement.grant,length),a.bytes)
    assert.equal(admission.inspect().materialBytes,b.bytes+replacement.bytes)
  })
})

await test('release aborts a pending encode and never exposes local file errors or path names',async()=>{
  await withGrantPicker(async(grants,{admission,file,setPick})=>{
    const pick=await grants.select('a',scope)
    assert.ok(pick)
    let release!:()=>void,started!:()=>void,encoded=0
    const entered=new Promise<void>(resolve=>{started=resolve})
    const gate=new Promise<void>(resolve=>{release=resolve})
    const pending=grants.use('a',scope,pick.grant,async(_bytes,signal?:AbortSignal)=>{
      started();await gate
      if(!signal?.aborted)encoded++
    })
    await entered
    grants.release('a',pick.grant)
    assert.equal(admission.inspect().materialBytes,pick.bytes)
    release()
    await assert.rejects(pending,/EXPIRED/)
    assert.equal(encoded,0)
    assert.equal(admission.inspect().materialBytes,0)
    setPick(async()=>file+'-not-found.png')
    await assert.rejects(grants.select('a',scope),/^Error: RETRIEVAL_SOURCE_CHANGED$/)
    setPick(async()=>{throw Error('chooser unavailable at '+file)})
    await assert.rejects(grants.select('a',scope),/^Error: RETRIEVAL_QUERY_FILE_UNAVAILABLE$/)
  })
})

await test('picker completion must recheck eligibility before reading the selected file',async()=>{
  await withGrantPicker(async(_grants,{admission,file})=>{
    let ready=true
    const grants=createQueryFileGrants({admission,current:()=>({state:'ready',identity:scope.libraryIdentity,generation:scope.generation}),
      canSelect:async()=>ready,select:async()=>{ready=false;return file+'.missing.png'}})
    await assert.rejects(grants.select('a',scope),/^Error: RETRIEVAL_NOT_QUALIFIED$/)
    assert.equal(admission.inspect().materialBytes,0)
  })
})

await test('invalid bytes and animation cannot replace the confirmed single-frame example',async()=>{
  await withGrantPicker(async(grants,{file,admission,setPick})=>{
    const active=await grants.select('a',scope)
    assert.ok(active)
    const input=Buffer.concat([Buffer.alloc(24*12*3,0),Buffer.alloc(24*12*3,255)])
    const animated=await sharp(input,{raw:{width:24,height:24,channels:3,pageHeight:12}}).webp({delay:[100,100]}).toBuffer()
    assert.equal((await sharp(animated).metadata()).pages,2)
    const unsupported=file+'.webp'
    setPick(async()=>unsupported)
    for(const bytes of [Buffer.from('not a picture'),animated]){
      await fs.writeFile(unsupported,bytes)
      await assert.rejects(grants.select('a',scope),/^Error: RETRIEVAL_IMAGE_UNSUPPORTED$/)
      assert.equal(admission.inspect().materialBytes,active.bytes)
      await grants.use('a',scope,active.grant,async()=>{})
    }
  })
})

await test('leaving a selection cancels the matching picker only, even if its reply is in transit',async()=>{
  await withGrantPicker(async(grants,{file,setPick,admission})=>{
    let finish!:(path:string)=>void
    setPick(()=>new Promise(resolve=>{finish=resolve}))
    const first=grants.select('a',scope,'first')
    grants.cancelSelection('a','first')
    finish(file)
    await assert.rejects(first,/EXPIRED/)
    const next=grants.select('a',scope,'second')
    grants.cancelSelection('a','first')
    grants.cancelSelection('b','second')
    finish(file)
    const reply=await next
    assert.ok(reply)
    grants.cancelSelection('a','first')
    assert.equal(await grants.use('a',scope,reply.grant,async data=>data.length),reply.bytes)
    grants.cancelSelection('a','second')
    await assert.rejects(grants.use('a',scope,reply.grant,async()=>{}),/EXPIRED/)
    assert.equal(admission.inspect().materialBytes,0)
  })
})
