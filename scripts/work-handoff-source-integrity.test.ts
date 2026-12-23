import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'
import type { WorkVideoRuntime } from '../src/main/work-mode/windows-video-runtime'
import { registerWorkMediaIpc } from '../src/main/ipc/work-media.ipc'
import { createWorkMediaController } from '../src/main/work-mode/work-media-controller'
import { createWorkspaceClient } from '../src/shared/client/workspace-client'
import type { MainIpcHandler } from '../src/main/ipc/ipc-registrar'
import { createWorkFileHandoffs } from '../src/main/work-mode/work-file-handoff'

// Isolated Host/SQLite/Copy regression using synthetic media and a controlled
// opener/decoder port; never invokes an external OS receiver or real user files.
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-handoff-source-integrity-')))
assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))

const library = path.join(root, 'library')
const handoffRoot = path.join(root, 'handoffs')
const alphaSource = path.join(root, 'alpha.png')
const betaSource = path.join(root, 'beta.png')
const replacementSource = path.join(root, 'replacement.png')
const videoSource = path.join(root, 'synthetic-clip.mp4')

await sharp({ create: { width: 40, height: 32, channels: 3, background: '#1458e4' } }).png().toFile(alphaSource)
await sharp({ create: { width: 36, height: 28, channels: 3, background: '#1aa64b' } }).png().toFile(betaSource)
await sharp({ create: { width: 52, height: 40, channels: 3, background: '#e53924' } }).png().toFile(replacementSource)
await fs.writeFile(
  videoSource,
  Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypisom'), 0, 0, 0, 0, ...Buffer.from('synthetic-mp4-fixture')])
)

const frameAPng = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#d93829' } }).png().toBuffer()
const frameBPng = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#2673d9' } }).png().toBuffer()
const videoMetadata = {
  protocol: 1 as const,
  durationTicks: 30_000_000,
  width: 32,
  height: 24,
  fpsNumerator: 24,
  fpsDenominator: 1,
  actualTicks: 0
}
const videoRuntime: WorkVideoRuntime = {
  identity: 'controlled-decoder:handoff-source-integrity',
  probe: async () => videoMetadata,
  frame: async (_file, ticks) => ({
    metadata: { ...videoMetadata, actualTicks: ticks },
    png: ticks < 15_000_000 ? frameAPng : frameBPng
  })
}

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const alphaSourceBytes = await fs.readFile(alphaSource)
const betaSourceBytes = await fs.readFile(betaSource)
const replacementBytes = await fs.readFile(replacementSource)

let selectedFiles = [alphaSource, betaSource]
const host = createActiveLibraryHost(
  createProductionActiveLibraryHostDependencies(
    {
      selectLibraryDirectory: async () => ({ kind: 'selected', directory: library }),
      selectLocalFiles: async () => ({ kind: 'selected', files: selectedFiles.map(filePath => ({ filePath })) })
    },
    { videoRuntime }
  )
)

const admission = createVisualAdmission({ memory: () => ({ free: 8 * 1024 ** 3, total: 16 * 1024 ** 3 }) })
let openCalls = 0
const handoffOptions = {
  host,
  admission,
  root: handoffRoot,
  open: async () => {
    openCalls++
    return ''
  },
  trash: async () => {
    throw Error('TRASH_NOT_EXPECTED')
  }
}

let db: Database.Database | undefined

try {
  const creation = await host.prepareCreate()
  if (creation.kind !== 'planned') throw Error('CREATE_PLAN_FAILED')
  await host.confirmCreate(creation.plan.receipt)

  const state = host.inspect()
  const scope = { libraryIdentity: state.identity!, generation: state.generation! }
  let status = await host.workMediaStatus(scope)
  await host.enableBasicAnalysis(
    { ...scope, sessionToken: status.sessionToken, expectedSchemaVersion: 1, allowUpgrade: true },
    new AbortController().signal
  )
  status = await host.workMediaStatus(scope)
  await host.enableWorkMedia({ ...scope, sessionToken: status.sessionToken, expectedSchemaVersion: 14, allowUpgrade: true })

  const imageIntake = await host.prepareAddAssets()
  if (imageIntake.kind !== 'planned') throw Error('IMAGE_INTAKE_FAILED')
  await host.dispatchAddAssets(imageIntake.plan.receipt)

  selectedFiles = [videoSource]
  await test('a busy or interrupted movie probe is retryable, without reporting an unsupported file or leaking internal messages',async()=>{
    const probe=videoRuntime.probe
    try{
      for(const [failure,expected] of [['VISUAL_ADMISSION_BUSY','video-resource-busy'],['internal failure at /private/decoder','video-check-failed']]){
        videoRuntime.probe=async()=>{throw Error(failure)}
        const attempt=await host.prepareAddAssets()
        if(attempt.kind!=='planned')throw Error('VIDEO_REVIEW_FAILED')
        const eligibility=attempt.plan.items[0].eligibility
        assert.equal(attempt.plan.confirmable,false)
        assert.equal(eligibility.kind==='excluded'&&eligibility.code,expected)
        assert.doesNotMatch(JSON.stringify(attempt),/private|VISUAL_ADMISSION/)
      }
    }finally{videoRuntime.probe=probe}
  })
  const videoIntake = await host.prepareAddAssets()
  if (videoIntake.kind !== 'planned') throw Error('VIDEO_INTAKE_FAILED')
  await host.dispatchAddAssets(videoIntake.plan.receipt)

  const assets = await host.listAssets()
  const alpha = assets.find(a => a.fileName === 'alpha.png')!
  const beta = assets.find(a => a.fileName === 'beta.png')!
  const clip = assets.find(a => a.fileName === 'synthetic-clip.mp4')!
  assert.ok(alpha && beta && clip)

  const focusAlpha={...scope,assetId:alpha.id,revision:alpha.revision}
  await test('focus authorizes an exact active original before any work set is created',async()=>{
    assert.deepEqual([alpha.width,alpha.height],[40,32])
    assert.deepEqual([clip.width,clip.height],[32,24])
    const image=await host.readFocusMedia(focusAlpha)
    assert.equal(image.type,'image/png')
    assert.deepEqual(Buffer.from(image.bytes),alphaSourceBytes)
    const video=await host.readFocusMedia({...scope,assetId:clip.id,revision:clip.revision})
    assert.equal(video.type,'video/mp4')
    assert.deepEqual(Buffer.from(video.bytes),await fs.readFile(videoSource))
    for(const patch of [{generation:'elsewhere'},{libraryIdentity:'other'},{revision:'old'},{assetId:'missing'}])
      await assert.rejects(host.readFocusMedia({...focusAlpha,...patch}))
  })

  const device = 'device:handoff-source-integrity'
  const catalog = await host.readWorkSets(scope, device)
  const set = (
    await host.writeWorkSet(
      {
        ...scope,
        sessionToken: catalog.sessionToken,
        allowUpgrade: true,
        command: { kind: 'create', value: { name: 'Handoff source integrity', assetIds: [alpha.id, beta.id, clip.id], columns: 3 } }
      },
      device
    )
  ).sets[0]

  const alphaScope = { ...scope, setId: set.id, assetId: alpha.id }
  const betaScope = { ...scope, setId: set.id, assetId: beta.id }
  const clipScope = { ...scope, setId: set.id, assetId: clip.id }

  let media = await host.readWorkMedia(clipScope)
  media = await host.writeWorkMedia({
    ...clipScope,
    sessionToken: media.sessionToken,
    expectedRevision: media.revision,
    command: { kind: 'capture', requestId: 'frame-a-request', requestedTicks: 10_000_000 }
  })
  const frameA = media.frames[0]
  media = await host.writeWorkMedia({
    ...clipScope,
    sessionToken: media.sessionToken,
    expectedRevision: media.revision,
    command: { kind: 'capture', requestId: 'frame-b-request', requestedTicks: 20_000_000 }
  })
  const frameB = media.frames.find(f => f.id !== frameA.id)!
  assert.ok(frameA && frameB)

  const frameABytes = (await host.readWorkMediaFile({ ...clipScope, frameId: frameA.id })).bytes
  const frameBBytes = (await host.readWorkMediaFile({ ...clipScope, frameId: frameB.id })).bytes

  db = new Database(path.join(library, '.dam', 'library.sqlite'), { readonly: true, fileMustExist: true })
  const originalPathFor = (assetId: string) => {
    const row = db!
      .prepare(
        `SELECT c.managed_original_ref AS originalRef
         FROM promotion_links p
         JOIN asset_candidates c ON c.candidate_identity = p.candidate_identity
         WHERE p.design_asset_identity = ?`
      )
      .get(assetId) as { originalRef: string } | undefined
    assert.ok(row?.originalRef?.startsWith('managed-original:'))
    return path.join(library, 'Originals', row.originalRef.slice('managed-original:'.length))
  }
  const alphaOriginalPath = originalPathFor(alpha.id)
  const betaOriginalPath = originalPathFor(beta.id)

  const actor = 'work-native:token-source-integrity'
  const files = createWorkFileHandoffs(handoffOptions)

  const alphaOriginal = await files.prepare(actor, { ...alphaScope, kind: 'original', action: 'prepare' })
  const alphaProcessed = await files.prepare(actor, {
    ...alphaScope,
    kind: 'processed-image',
    action: 'prepare',
    imageTransform: { format: 'png', quality: 90, stripMetadata: true }
  })
  const betaOriginal = await files.prepare(actor, { ...betaScope, kind: 'original', action: 'prepare' })
  const frameAHandoff = await files.prepare(actor, {
    ...clipScope,
    kind: 'reference-frame',
    frameId: frameA.id,
    action: 'prepare'
  })
  const frameBHandoff = await files.prepare(actor, {
    ...clipScope,
    kind: 'reference-frame',
    frameId: frameB.id,
    action: 'prepare'
  })
  const editFrame = { ...clipScope, kind:'processed-image' as const, action:'prepare' as const, frameId:frameA.id,
    expectedSources:[{assetId:clip.id,revision:clip.revision}],
    imageTransform:{format:'png' as const,quality:90,stripMetadata:true,rotation:90 as const,mirror:true,
      annotations:[{kind:'redact' as const,x:0,y:0,width:0.5,height:0.5,color:'#000000'}]}}
  const frameReview=await files.reviewImage(actor,editFrame)
  assert.equal(frameReview.sourceSha256,sha(frameABytes))
  assert.equal(frameReview.frameTicks,frameA.actualTicks)
  assert.equal(frameReview.positions,undefined)
  assert.deepEqual([frameReview.image.width,frameReview.image.height],[24,32])
  await assert.rejects(files.prepare(actor,{...editFrame,frameId:frameB.id,reviewDigest:frameReview.digest}),/核对|变化/)
  const frameProcessed=await files.prepare(actor,{...editFrame,reviewDigest:frameReview.digest})
  assert.equal(frameProcessed.sha256,frameReview.sha256)
  const redacted=await sharp((await files.readFile(frameProcessed.id)).bytes).removeAlpha().raw().toBuffer()
  assert.deepEqual([...redacted.subarray(0,3)],[0,0,0])
  assert.deepEqual([...redacted.subarray(-3)],[217,56,41])
  const baselineDirs = (await fs.readdir(handoffRoot)).sort()

  await test('baseline intact single-item handoffs allow readback and re-open', async () => {
    assert.deepEqual(Buffer.from((await files.readFile(alphaOriginal.id)).bytes), alphaSourceBytes)
    assert.deepEqual(Buffer.from((await files.readFile(frameAHandoff.id)).bytes), Buffer.from(frameABytes))
    const opened = await files.openExisting(actor, alphaOriginal.id)
    assert.equal(opened.status, 'open-requested')
    assert.equal(openCalls, 1)
  })

  await test('a cached preview is not a substitute for an unreadable original during preparation',async()=>{
    const backup=await fs.readFile(alphaOriginalPath)
    await fs.unlink(alphaOriginalPath)
    try{
      await assert.rejects(host.readFocusMedia(focusAlpha))
      await assert.rejects(files.prepare(actor,{...alphaScope,kind:'preview',action:'prepare'}))
      assert.deepEqual((await fs.readdir(handoffRoot)).sort(),baselineDirs)
    }finally{await fs.writeFile(alphaOriginalPath,backup)}
  })

  await test('missing managed original rejects single-item historical readback and re-open', async () => {
    const opensBefore = openCalls
    const backup = await fs.readFile(alphaOriginalPath)
    await fs.unlink(alphaOriginalPath)
    try {
      const cold = createWorkFileHandoffs(handoffOptions)
      for (const instance of [files, cold]) {
        await assert.rejects(
          instance.readFile(alphaOriginal.id),
          'readFile must reject when managed original is missing on disk'
        )
        await assert.rejects(
          instance.openExisting(actor, alphaOriginal.id),
          'openExisting must reject when managed original is missing on disk'
        )
        await assert.rejects(
          instance.nativeFile(actor, alphaOriginal.id),
          'nativeFile must reject when managed original is missing on disk'
        )
        await assert.rejects(
          instance.readFile(alphaProcessed.id),
          'processed-image readFile must reject when managed original is missing on disk'
        )
        await assert.rejects(
          instance.openExisting(actor, alphaProcessed.id),
          'processed-image openExisting must reject when managed original is missing on disk'
        )
      }
      assert.equal(openCalls, opensBefore, 'OS opener must never be invoked when original is missing')
      assert.deepEqual(
        Buffer.from((await files.readFile(betaOriginal.id)).bytes),
        betaSourceBytes,
        'unaffected asset handoff remains readable'
      )
    } finally {
      await fs.writeFile(alphaOriginalPath, backup)
    }
  })

  await test('replaced managed original content rejects single-item historical readback and re-open', async () => {
    const opensBefore = openCalls
    const backup = await fs.readFile(alphaOriginalPath)
    const sameLengthReplaced = Buffer.from(backup)
    sameLengthReplaced[sameLengthReplaced.length - 1] ^= 0xff

    try {
      for (const mutated of [replacementBytes, sameLengthReplaced]) {
        await fs.writeFile(alphaOriginalPath, mutated)
        await assert.rejects(host.readFocusMedia(focusAlpha))
        const cold = createWorkFileHandoffs(handoffOptions)
        for (const instance of [files, cold]) {
          await assert.rejects(
            instance.readFile(alphaOriginal.id),
            'readFile must reject when managed original content was replaced'
          )
          await assert.rejects(
            instance.openExisting(actor, alphaOriginal.id),
            'openExisting must reject when managed original content was replaced'
          )
          await assert.rejects(
            instance.nativeFile(actor, alphaOriginal.id),
            'nativeFile must reject when managed original content was replaced'
          )
          await assert.rejects(
            instance.readFile(alphaProcessed.id),
            'processed-image readFile must reject when managed original content was replaced'
          )
          await assert.rejects(
            instance.openExisting(actor, alphaProcessed.id),
            'processed-image openExisting must reject when managed original content was replaced'
          )
        }
      }
      assert.equal(openCalls, opensBefore, 'OS opener must never be invoked when original content was replaced')
    } finally {
      await fs.writeFile(alphaOriginalPath, backup)
    }
  })

  await test('deleted reference frame rejects historical reference-frame readback and re-open', async () => {
    const opensBefore = openCalls
    const latest = await host.readWorkMedia(clipScope)
    await host.writeWorkMedia({
      ...clipScope,
      sessionToken: latest.sessionToken,
      expectedRevision: latest.revision,
      command: { kind: 'remove', frameId: frameA.id }
    })
    await assert.rejects(host.readWorkMediaFile({ ...clipScope, frameId: frameA.id }))
    await assert.rejects(files.prepare(actor,{...editFrame,reviewDigest:frameReview.digest}),/参考帧/)
    await assert.rejects(files.readFile(frameProcessed.id),/参考帧/)
    await assert.rejects(createWorkFileHandoffs(handoffOptions).openExisting(actor,frameProcessed.id),/参考帧/)

    const cold = createWorkFileHandoffs(handoffOptions)
    for (const instance of [files, cold]) {
      await assert.rejects(
        instance.readFile(frameAHandoff.id),
        'reference-frame readFile must reject after the reference frame is deleted'
      )
      await assert.rejects(
        instance.openExisting(actor, frameAHandoff.id),
        'reference-frame openExisting must reject after the reference frame is deleted'
      )
      await assert.rejects(
        instance.nativeFile(actor, frameAHandoff.id),
        'reference-frame nativeFile must reject after the reference frame is deleted'
      )
    }
    assert.equal(openCalls, opensBefore, 'OS opener must never be invoked for a deleted reference frame')
    const history=await cold.list(clipScope)
    assert.ok(history.some(r=>r.id===frameBHandoff.id && !r.unavailable))
    assert.ok(history.some(r=>r.id===frameAHandoff.id && r.unavailable))
    assert.deepEqual(
      Buffer.from((await cold.readFile(frameBHandoff.id)).bytes),
      Buffer.from(frameBBytes),
      'remaining reference frame handoff stays readable'
    )
  })

  await test('explicit version review covers every target at preparation and again before dispatch', async()=>{
    const source={assetId:alpha.id,revision:alpha.revision}
    const other={assetId:beta.id,revision:beta.revision}
    const rejected={...alphaScope,kind:'zip' as const,action:'prepare' as const,assetIds:[alpha.id,beta.id]}
    for(const expectedSources of [[source],[other,source],[source,source],[source,{...other,revision:'old'}]]){
      await assert.rejects(files.prepare(actor,{...rejected,expectedSources}))
    }
    await assert.rejects(files.prepare(actor,{...alphaScope,kind:'original',action:'prepare',expectedSources:[{...source,revision:'old'}]}))
    const temp=createWorkFileHandoffs({...handoffOptions,trash:async file=>fs.unlink(file)})
    const receipt=await temp.prepare(actor,{...rejected,expectedSources:[source,other]})
    assert.equal(receipt.archive?.count,2)
    const drift=createWorkFileHandoffs({...handoffOptions,host:new Proxy(host,{get(target,property){
      if(property==='readAssetContext')return async(ids:string[])=>{
        const context=await host.readAssetContext(ids)
        return {...context,assets:context.assets.map(item=>item.id===beta.id?{...item,revision:'new'}:item)}
      }
      return Reflect.get(target,property)
    }})})
    await assert.rejects(drift.readFile(receipt.id))
    await assert.rejects(drift.openExisting(actor,receipt.id))
    await temp.clear(receipt.id)
  })

  await test('native open and drag deliver only a verified original copy while the requesting window is current', async()=>{
    const calls:string[]=[]
    const controller=createWorkMediaController({host,files,changed:()=>{},drag:{
      icon:async()=>Buffer.from('icon'),
      start:(owner,file)=>calls.push(owner+' '+file)
    }})
    let current=true
    const guard=()=>{if(!current)throw Error('Window is no longer current')}
    const open=(id:string)=>controller.openFile(actor,{id},guard)
    const drag=(id:string)=>controller.dragFile(actor,{id},guard)
    const initial=openCalls
    assert.equal((await open(alphaOriginal.id)).success,true)
    assert.equal(openCalls,initial+1)
    assert.equal((await drag(alphaOriginal.id)).success,true)
    assert.equal(calls.length,1)
    assert.ok(calls[0].endsWith(alphaOriginal.fileName))
    assert.equal((await drag(frameAHandoff.id)).success,false)
    assert.equal((await open(frameAHandoff.id)).success,false)
    current=false
    assert.equal((await open(alphaOriginal.id)).success,false)
    assert.equal((await drag(alphaOriginal.id)).success,false)
    const review=await controller.reviewImage(actor,{...alphaScope,kind:'processed-image',action:'prepare',expectedSources:[{assetId:alpha.id,revision:alpha.revision}],
      imageTransform:{quality:95,format:'png',stripMetadata:true,rotation:90}})
    assert.equal(review.success,true)
    if(!review.success)throw Error('Missing image review')
    assert.equal(review.value.image.width,32)
    assert.equal(review.value.image.height,40)
    assert.equal(calls.length,1)
    assert.equal(openCalls,initial+1)
  })

  // ADR 0495: only video storage preparation remains reachable from a client.
  await test('retired work-file channels stay unreachable and video preparation rejects untrusted senders', async()=>{
    const registered=new Map<string,MainIpcHandler>()
    let trusted=true
    registerWorkMediaIpc({host,isMain:()=>trusted,handle:(channel,fn)=>{registered.set(channel,fn)}})
    assert.deepEqual([...registered.keys()].sort(),['work-media:enable','work-media:status'])
    const sender={} as Parameters<MainIpcHandler>[0]
    const transport={invoke:async(channel:string,...args:unknown[])=>registered.get(channel)!(sender,...args),on:()=>{},removeListener:()=>{}}
    for(const nativeFiles of [false,true])assert.ok(!('workSets' in createWorkspaceClient({...transport,nativeFiles})))
    const {videoImport}=createWorkspaceClient(transport)
    const scope={libraryIdentity:alphaScope.libraryIdentity,generation:alphaScope.generation}
    const status=await videoImport.mediaStatus(scope)
    assert.equal(status.success,true)
    if(!status.success)throw Error('Missing video storage status')
    trusted=false
    for(const refused of [await videoImport.mediaStatus(scope),await videoImport.mediaEnable({...scope,sessionToken:status.value.sessionToken,
      expectedSchemaVersion:status.value.schemaVersion,allowUpgrade:true})]){
      assert.equal(refused.success,false)
      assert.equal((refused as {code?:string}).code,'UNTRUSTED_SENDER')
    }
  })

  await test('unavailable managed copies can be cleaned up explicitly without reading them back for delivery',async()=>{
    const trashed:string[]=[]
    const cleanup=createWorkFileHandoffs({...handoffOptions,trash:async file=>{trashed.push(file);await fs.unlink(file)}})
    const temporary=await cleanup.prepare(actor,{...betaScope,kind:'original',action:'prepare'})
    const original=await fs.readFile(betaOriginalPath)
    await fs.unlink(betaOriginalPath)
    try{
      await assert.rejects(cleanup.readFile(temporary.id))
      await cleanup.clear(temporary.id)
      assert.deepEqual(trashed,[path.join(handoffRoot,temporary.id.slice(8),temporary.fileName)])
    }finally{await fs.writeFile(betaOriginalPath,original)}
  })

  await test('post-conditions: handoff directory, source digests and admission permits remain clean', async () => {
    assert.deepEqual((await fs.readdir(handoffRoot)).sort(), baselineDirs)
    assert.equal(sha(await fs.readFile(alphaOriginalPath)), sha(alphaSourceBytes))
    assert.equal(sha(await fs.readFile(betaOriginalPath)), sha(betaSourceBytes))
    assert.equal(admission.resourceStatus().materialBytes, 0)
    assert.equal(admission.inspect().requests, 0)
  })
} finally {
  db?.close()
  await host.close()
  assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))
  assert.ok(path.basename(root).startsWith('dam-handoff-source-integrity-'))
  await fs.rm(root, { recursive: true, force: true })
}
