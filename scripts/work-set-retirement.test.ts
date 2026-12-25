import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import {createActiveLibraryHost} from '../src/main/library-lifecycle'
import {createProductionActiveLibraryHostDependencies} from '../src/main/library-lifecycle/production-active-library-dependencies'
import {enableWorkSetStorage} from '../src/main/library-lifecycle/work-set.schema'
import {assertLibraryDataSchema} from '../src/main/library-lifecycle/library-materialization.internal'
import {build} from 'esbuild'
import {legacySchemaImport} from './fixtures/legacy-schema-import'
import {pathToFileURL} from 'node:url'
import {readFrozenLibrarySource} from './fixtures/read-frozen-library-source'
import {readLibraryManifestDeclaration} from '../src/main/library-lifecycle/library-manifest.tracer'
import {openReadonlyLibraryDatabase} from '../src/main/library-lifecycle/readonly-library-database.internal'
import {applyWorkMediaSchema} from '../src/main/work-mode/work-media.schema'
import {CURRENT_MANAGED_SCHEMA_VERSION} from '../src/main/library-lifecycle/library-schema-version'
import {readRetiredWorkSet,seedRetiredWorkSet} from './fixtures/retired-work-set'

/** Frames captured by older versions have no screen any more. Their rows and files stay. */
async function keepsFrames() {
  const directory=path.join(root,'frames')
  const host=createActiveLibraryHost(createProductionActiveLibraryHostDependencies({selectLibraryDirectory:async()=>({kind:'selected',directory}),
    selectLocalFiles:async()=>({kind:'selected',files:[{filePath:source}]})}))
  try {
    const plan=await host.prepareCreate();if(plan.kind!=='planned')throw Error('CREATE')
    await host.confirmCreate(plan.plan.receipt)
    const add=await host.prepareAddAssets();if(add.kind!=='planned')throw Error('ADD')
    await host.dispatchAddAssets(add.plan.receipt)
    const [{id}]=await host.listAssets()
    await host.close()
    const file=path.join(directory,'.dam','library.sqlite'),name='reference-frame.png'
    const png=await sharp({create:{width:20,height:20,channels:3,background:'#118844'}}).png().toBuffer()
    const picture=path.join(directory,'.dam','required-previews',name)
    await fs.writeFile(picture,png)
    const db=new Database(file)
    db.pragma('foreign_keys=ON')
    db.transaction(()=>applyWorkMediaSchema(db))()
    assertLibraryDataSchema(db)
    db.close()
    seedRetiredWorkSet(file,{id:'work-set:frames',name:'Frames',assetIds:[id],columns:1})
    const write=new Database(file)
    write.prepare("INSERT INTO work_media_state VALUES('work-set:frames',?,3,'source:one','https://fixture.invalid/clip',20,'frame:one',90)").run(id)
    write.prepare("INSERT INTO work_reference_frames VALUES('frame:one','work-set:frames',?,'request:one','source:one',20,20,10000000,0,'note',?,?,?,'2026-10-01','fixture','none',1)")
      .run(id,'required-previews/'+name,png.length,createHash('sha256').update(png).digest('hex'))
    write.close()
    const rows=()=>{
      const read=new Database(file,{readonly:true})
      try{return ['work_media_state','work_reference_frames'].map(table=>read.prepare('SELECT * FROM '+table).all())}finally{read.close()}
    }
    const saved=rows()
    assert.deepEqual(saved.map(list=>list.length),[1,1])
    await host.open()
    const {identity,generation}=host.inspect()
    await host.upgradeLibrary({libraryIdentity:identity!,generation:generation!})
    await host.close()
    await host.reopen()
    assert.equal(host.inspect().state,'ready')
    assert.deepEqual(rows(),saved)
    assert.deepEqual(await fs.readFile(picture),png)
  } finally {await host.close()}
}

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-work-retirement-'))),directory=path.join(root,'library'),source=path.join(root,'public.png')
await sharp({create:{width:80,height:90,channels:3,background:'#557799'}}).png().toFile(source)
const digest=async()=>createHash('sha256').update(await fs.readFile(source)).digest('hex'),before=await digest()
const hooks:{afterDdl?:()=>void;beforeCommit?:()=>void}={}
const host=createActiveLibraryHost({...createProductionActiveLibraryHostDependencies({selectLibraryDirectory:async()=>({kind:'selected',directory}),selectLocalFiles:async()=>({kind:'selected',files:[{filePath:source}]})}),tagIntentTestHooks:hooks})
try{
 const plan=await host.prepareCreate();if(plan.kind!=='planned')throw Error('CREATE');await host.confirmCreate(plan.plan.receipt)
 const add=await host.prepareAddAssets();if(add.kind!=='planned')throw Error('ADD');await host.dispatchAddAssets(add.plan.receipt);const asset=(await host.listAssets())[0]
 await host.close()
 const file=path.join(directory,'.dam','library.sqlite'),db=new Database(file);db.pragma('foreign_keys=ON');enableWorkSetStorage(db)
 const layout={x:100,y:80,width:640,height:520,presentation:'expanded',pinned:true,open:true}
 db.prepare('INSERT INTO work_sets VALUES(?,?,?,?,?,?,?)').run('work-set:legacy','Legacy','historical note',2,4,'["#557799"]','2026-10-01')
 db.prepare('INSERT INTO work_set_members VALUES(?,?,?)').run('work-set:legacy',asset.id,0)
 db.prepare('INSERT INTO work_window_layouts VALUES(?,?,?)').run('work-set:legacy','device:test',JSON.stringify(layout))
 assertLibraryDataSchema(db);db.close();await host.open();const active=host.inspect(),scope={libraryIdentity:active.identity!,generation:active.generation!}
 const readLegacy=new Database(file,{readonly:true});assert.equal((readLegacy.prepare('SELECT note FROM work_sets').get() as {note:string}).note,'historical note');assert.equal(readLegacy.pragma('user_version',{simple:true}),7);readLegacy.close()
 for(const point of ['afterDdl','beforeCommit'] as const){
  hooks[point]=()=>{throw Error('RETIREMENT_FAILURE')}
  await assert.rejects(host.upgradeLibrary(scope),/RETIREMENT_FAILURE/)
  delete hooks[point]
  const preserved=new Database(file,{readonly:true});assert.equal(preserved.pragma('user_version',{simple:true}),7);assert.equal((preserved.prepare('SELECT note FROM work_sets').get() as {note:string}).note,'historical note');assert.equal((preserved.prepare('SELECT revision FROM work_sets').get() as {revision:number}).revision,4);preserved.close()
 }
 assert.equal((await host.upgradeLibrary(scope)).outdated,false)
 await host.close();const current=new Database(file);current.pragma('foreign_keys=ON');assert.equal(current.pragma('user_version',{simple:true}),CURRENT_MANAGED_SCHEMA_VERSION);assertLibraryDataSchema(current)
 const backups=path.join(directory,'.dam','schema-backups');let recovered=0
 for(const name of await fs.readdir(backups)){const backupFile=path.join(backups,name,'library.sqlite'),backup=new Database(backupFile,{readonly:true});assert.equal(backup.pragma('user_version',{simple:true}),7);assert.equal((backup.prepare('SELECT note FROM work_sets').get() as {note:string}).note,'historical note');assert.equal((backup.prepare('SELECT colors_json FROM work_sets').get() as {colors_json:string}).colors_json,'["#557799"]');assert.deepEqual(backup.prepare('SELECT asset_id FROM work_set_members').pluck().all(),[asset.id]);backup.close();recovered++}
 assert.ok(recovered>=1,'The actual retired database backup retains recoverable content')
 const fixture=path.resolve('scripts/fixtures/work-set-v15'),frozen=await readFrozenLibrarySource(fixture,JSON.parse(await fs.readFile(path.join(fixture,'manifest.json'),'utf8'))),oldReader=path.join(root,'old-v15-reader.mjs')
 await build({stdin:{contents:frozen['library-open-control-store.internal.ts'],loader:'ts',resolveDir:path.resolve('src/main/library-lifecycle')},outfile:oldReader,bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent',plugins:[legacySchemaImport,{name:'frozen-version',setup(builder){builder.onResolve({filter:/library-schema-version$/},()=>({path:'frozen-v15',namespace:'frozen'}));builder.onLoad({filter:/.*/,namespace:'frozen'},()=>({contents:frozen['library-schema-version.ts'],loader:'ts'}))}}]})
 // Resolve dependencies from the repository, without importing an old runtime or credentials.
 const oldSource=await fs.readFile(oldReader,'utf8'),resolvedSource=oldSource.replace('from "better-sqlite3"','from '+JSON.stringify(path.resolve('node_modules/better-sqlite3/lib/index.js')));await fs.writeFile(oldReader,resolvedSource)
 const reader=await import(pathToFileURL(oldReader).href),manifest=readLibraryManifestDeclaration(new Uint8Array(await fs.readFile(path.join(directory,'.dam','library.manifest.json'))));assert.equal(manifest.kind,'compatible');if(manifest.kind!=='compatible')throw Error('MANIFEST')
 const dbHash=()=>fs.readFile(file).then(bytes=>createHash('sha256').update(bytes).digest('hex')),beforeOld=await dbHash(),readonly=openReadonlyLibraryDatabase(file);try{assert.equal(reader.inspectLibraryControlStore(readonly,manifest.declaration).kind,'unsupported')}finally{readonly.close()};assert.equal(await dbHash(),beforeOld)
 const columns=(current.pragma('table_info(work_sets)') as {name:string}[]).map(c=>c.name);assert.equal(columns.includes('note'),false);assert.equal(columns.includes('colors_json'),false);assert.deepEqual(current.pragma('foreign_key_check'),[]);current.close()
 await host.open();const reopened=host.inspect(),after=readRetiredWorkSet(file,'work-set:legacy')
 assert.deepEqual(after,{name:'Legacy',revision:4,assetIds:[asset.id],layout})
 assert.equal(await digest(),before)
 const bookScope={libraryIdentity:reopened.identity!,generation:reopened.generation!,assetId:asset.id},ocr=await host.readOcr(bookScope),projection=(await host.listAssets()).find(a=>a.id===asset.id)!
 const ocrSaved=await host.commitOcr({...bookScope,sessionToken:ocr.sessionToken,expectedRevision:ocr.revision,allowUpgrade:false,evidence:{id:'ocr:preserve-correction',assetId:asset.id,assetRevision:projection.revision,sourceRef:projection.thumbnailRef,inputSha256:'a'.repeat(64),createdAt:new Date().toISOString(),observation:{engine:'rapidocr-onnxruntime',version:'1.4.4',recipe:'rapidocr-preview-v1',modelSha256:{det:'a'.repeat(64),cls:'b'.repeat(64),rec:'c'.repeat(64)},width:80,height:90,elapsedMs:1,threshold:.5,blocks:[]}}})
 await host.correctOcr({...bookScope,sessionToken:ocrSaved.sessionToken,expectedRevision:ocrSaved.revision,evidenceId:'ocr:preserve-correction',text:'Human correction must remain'})
 assert.equal((await host.readOcr(bookScope)).editedText,'Human correction must remain')
 await keepsFrames()
 console.log('PASS explicit retirement: read-only/cancel preserves old fields, backed-up Host migration removes fields and retains references/layout/revisions/frames/Original, schema and actual reopen remain valid.')
}finally{await host.close();await fs.rm(root,{recursive:true,force:true})}
