import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import { createActiveLibraryHost } from '../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../src/main/library-lifecycle/production-active-library-dependencies'
import { readAssets, readAssetContext } from '../src/main/library-lifecycle/active-library-asset-queries'
import { enableIntakeRecoveryStorage } from '../src/main/library-lifecycle/intake-recovery.schema'

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-scoped-assets-')))
const source = path.join(root, 'generated.png')
await sharp({ create: { width: 32, height: 24, channels: 3, background: '#227799' } }).png().toFile(source)
const library = path.join(root, 'library')
const host = createActiveLibraryHost(createProductionActiveLibraryHostDependencies({ selectLibraryDirectory: async () => ({ kind: 'selected', directory: library }), selectLocalFiles: async () => ({ kind: 'selected', files: [{ filePath: source }] }) }))
const plan = await host.prepareCreate(); if (plan.kind !== 'planned') throw new Error('Fixture failed')
await host.confirmCreate(plan.plan.receipt)
const copy = await host.prepareAddAssets(); if (copy.kind !== 'planned') throw new Error('Fixture failed')
await host.dispatchAddAssets(copy.plan.receipt)
const db = new Database(path.join(library, '.dam', 'library.sqlite'))
try {
  const seed = (await host.listAssets())[0]
  const tag = await host.createTag({ name: 'Generated tag' }); await host.createTagAlias(tag.id, 'Generated alias'); await host.addTagToAsset(seed.id, tag.id)
  enableIntakeRecoveryStorage(db)
  const clone = (table: string) => {
    const row = db.prepare(`SELECT * FROM ${table} LIMIT 1`).get() as Record<string, unknown>
    const keys = Object.keys(row)
    const insert = db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    return (overrides: Record<string, unknown>) => insert.run(...keys.map(key => key in overrides ? overrides[key] : row[key]))
  }
  const asset = clone('assets'), request = clone('capture_requests'), candidate = clone('asset_candidates'), promotion = clone('promotion_links'), lifecycle = clone('asset_lifecycle'), relation = clone('asset_tags')
  // Metadata-only scale fixture. These clones are not evidence of 10,000 real imported files.
  db.transaction(() => {
    for (let i = 0; i < 10000; i++) {
      const id = `asset:scale:${i}`, captureId = `capture:scale:${i}`, candidateId = `candidate:scale:${i}`
      asset({ id, title: `Synthetic ${i}`, file_name: `${i}.png` })
      request({ capture_request_identity: captureId, batch_identity: `batch:scale:${i}`, plan_item_identity: `item:scale:${i}`, candidate_identity: candidateId, original_storage_object_identity: `original:scale:${i}` })
      candidate({ candidate_identity: candidateId, capture_request_identity: captureId, original_storage_object_identity: `original:scale:${i}` })
      promotion({ promotion_link_identity: `promotion:scale:${i}`, candidate_identity: candidateId, design_asset_identity: id })
      lifecycle({ design_asset_identity: id })
      relation({ id: `tag:scale:${i}`, asset_id: id })
    }
  })()
  if(process.env.DAM_MEASURE_SEARCH_ROUTE==='1'){
    const {withLibraryRoute}=await import('./test-support/library-route')
    const scope={libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!}
    await host.rebuildSearchIndex()
    await withLibraryRoute(async page=>{
      await page.getByRole('button',{name:'查看 Blue poster'}).waitFor()
      const calls:{query:string;ms:number;total:number}[]=[]
      await page.exposeFunction('scaleSearch',async(request:Parameters<typeof host.searchAssetPage>[0])=>{
        const start=performance.now()
        const result=await host.searchAssetPage({...request,...scope})
        calls.push({query:request.query,ms:Math.round(performance.now()-start),total:result.total})
        return result
      })
      await page.evaluate(()=>{
        const w=window as any
        w.damClient.searchAssetsPage=w.scaleSearch
        w.damClient.mediaUrl=()=>'https://fixture.invalid/blue.svg'
      })
      const input=page.getByRole('textbox',{name:'搜索素材'})
      for(let i=0;i<16;i++){
        for(const wide of [false,true]){
          const submit=(i%4<2)===wide
          const query=wide?'Generated alias':'Synthetic '+(9999-i)
          const title=wide?'Synthetic 0':query
          const ready=await input.evaluateHandle((el,title)=>{
            const timing={input:0,ready:0}
            el.addEventListener('input',()=>{
              timing.input=window.performance.now()
              const check=()=>{
                const button=document.querySelector<HTMLButtonElement>(`button[aria-label="查看 ${title}"]`)
                if(button&&!button.disabled){
                  const r=button.getBoundingClientRect()
                  if(button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))){
                    timing.ready=window.performance.now()
                    return
                  }
                }
                if(window.performance.now()-timing.input<3000)requestAnimationFrame(check)
              }
              requestAnimationFrame(check)
            },{once:true})
            return timing
          },title)
          const before=calls.length
          const start=performance.now()
          await input.fill(query)
          if(submit)await input.press('Enter')
          const target=page.getByRole('button',{name:'查看 '+title,exact:true})
          await target.click({trial:true,timeout:3000})
          const elapsedMs=Math.round(performance.now()-start)
          const timing=await ready.jsonValue()
          await ready.dispose()
          assert.ok(timing.input>0&&timing.ready>timing.input)
          const readyMs=Math.round(timing.ready-timing.input)
          assert.equal(calls.length,before+1)
          const result=calls[before]
          assert.equal(result.query,query)
          assert.equal(result.total,wide?10001:1)
          console.log(JSON.stringify({operation:'route',submit,readyMs,elapsedMs,...result}))
        }
      }
    })
  }else if(process.env.DAM_MEASURE_SCOPED_SEARCH==='1'){
    const scope={libraryIdentity:host.inspect().identity!,generation:host.inspect().generation!}
    const buildStart=performance.now()
    await host.rebuildSearchIndex()
    const duration=(start:number)=>Math.round((performance.now()-start)*10)/10
    console.log(JSON.stringify({operation:'rebuild',count:10001,ms:duration(buildStart)}))
    const cases = [
      {query:'Synthetic 9999',total:1},
      {query:'',total:10001},
      {query:'',untagged:true,total:0},
      {query:'',unclassified:true,total:10001},
      {query:'',mediaType:'image' as const,total:10001},
      {query:'Generated alias',total:10001},
      {query:'missing-word',total:0}
    ]
    const samples=Number(process.env.DAM_SEARCH_SAMPLES||5)
    const leases:Array<()=>Promise<void>>=[]
    const remember=(request:Parameters<typeof host.searchAssetPage>[0],page:Awaited<ReturnType<typeof host.searchAssetPage>>)=>{
      const cursor=page.nextCursor
      if(!cursor)return
      const ids=new Set(page.matches.map(m=>m.asset.id))
      leases.push(async()=>{
        const next=await host.searchAssetPage({...request,cursor})
        assert.equal(next.matches.length,80)
        assert.ok(next.matches.every(m=>!ids.has(m.asset.id)))
      })
    }
    for(const {total,...options} of cases){
      const times:number[]=[]
      for(let i=0;i<samples;i++){
        const start=performance.now()
        // Materialize the normal sorted result on every run. Only three iterations
        // per case lease a cursor. Later samples discard it to stay within the 16 live leases.
        const request={...scope,...options,sort:'relevance' as const,tagScope:'confirmed-only' as const,limit:80,retainSnapshot:i<3}
        const page=await host.searchAssetPage(request)
        times.push(duration(start))
        remember(request,page)
        assert.equal(page.total,total,JSON.stringify(options))
        assert.equal(page.matches.length,Math.min(total,80))
      }
      const ordered=times.slice().sort((a,b)=>a-b)
      console.log(JSON.stringify({options,total,times,p95:ordered[Math.ceil(samples*.95)-1]}))
    }
    const wide={...scope,query:'',tagScope:'confirmed-only' as const,limit:80}
    for(let i=leases.length;i<16;i++)remember(wide,await host.searchAssetPage(wide))
    assert.equal(leases.length,16)
    await assert.rejects(host.searchAssetPage(wide),{code:'library-operation-failed'})
    for(const query of ['', 'Generated alias']){
      const durations:number[]=[]
      for(let i=0;i<samples;i++){
        const start=performance.now()
        const page=await host.searchAssetPage({...wide,query,retainSnapshot:false})
        durations.push(duration(start))
        assert.equal(page.total,10001)
        assert.equal(page.matches.length,80)
        assert.equal(page.nextCursor,null)
      }
      console.log(JSON.stringify({operation:'with-16-leases',query,durations}))
    }
    for(const readNext of leases)await readNext()
    await assert.rejects(host.searchAssetPage(wide),{code:'library-operation-failed'})
  }
  const selected = ['asset:scale:9999', seed.id, 'asset:missing']
  const startAll = performance.now(); const all = readAssets(db); const allMs = performance.now() - startAll
  const startSelected = performance.now(); const context = readAssetContext(db, selected); const selectedMs = performance.now() - startSelected
  assert.equal(all.length, 10001)
  assert.equal(context.schemaVersion, 4)
  assert.deepEqual([...context.assets].sort((a,b) => a.id.localeCompare(b.id)), all.filter(asset => selected.includes(asset.id)).sort((a,b) => a.id.localeCompare(b.id)))
  assert.deepEqual(context.assets[0].tagAliases, ['Generated alias'])
  assert.deepEqual(readAssetContext(db, []).assets, [])
  assert.equal(readAssetContext(db, [seed.id, seed.id]).assets.length, 1)
  assert.throws(() => readAssetContext(db, Array(501).fill(seed.id)))
  assert.throws(() => readAssetContext(db, ["' OR 1=1 --"]))
  // An unrelated invalid alias must not be parsed by a selected-asset action.
  const bad = await host.createTag({ name: 'Unrelated metadata' })
  await host.addTagToAsset('asset:scale:2', bad.id)
  db.prepare('UPDATE tags SET aliases=? WHERE id=?').run('{invalid fixture', bad.id)
  assert.equal((await host.readAssetContext([seed.id])).assets.length, 1)
  assert.throws(() => readAssets(db))
  db.prepare("UPDATE tags SET aliases='[]' WHERE id=?").run(bad.id)
  const selectedAsset = (await host.readAssetContext(['asset:scale:9999'])).assets[0]
  const trash = await host.prepareTrash({ designAssetIdentity: selectedAsset.id, expectedRevision: selectedAsset.revision })
  await host.dispatchTrash({ kind: 'confirm-plan', planReceipt: trash.plan.receipt })
  assert.equal((await host.readAssetContext(['asset:scale:9999'])).assets.length, 0)
  await host.close()
  await assert.rejects(host.readAssetContext([seed.id]))
  console.log(JSON.stringify({ result: 'passed', fixtureAssets: 10001, selectedReturned: 2, allMs: Number(allMs.toFixed(2)), selectedMs: Number(selectedMs.toFixed(2)), unrelatedMetadataExcluded: true, realLibrary: false }))
} finally { db.close(); await host.close(); await fs.rm(root, { recursive: true, force: true }) }
