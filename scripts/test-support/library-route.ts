import os from 'node:os'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser, type Page, type Route } from 'playwright'

import {textFirstTrial} from './text-first'

export interface LibraryFixture {
  compareDelivery?:boolean
  assets?: {id:string;title:string;file_name:string;thumbnail_path:string;width:number;height:number;ai_caption:string;ai_caption_is_user_edited?:number;file_type:string}[]
  withSettings?:boolean
  withFocusMedia?:boolean
  withSmartFilters?:boolean
  media?(route:Route): Promise<void>
}

/** The fixture's picture lane returns every row, so tests about text results choose text search first. */
export async function searchByTextOnly(page:Page) {
  await page.getByRole('button',{name:'筛选',exact:true}).click()
  await page.getByRole('combobox',{name:'素材查找方式'}).selectOption('lexical')
  await page.getByRole('button',{name:'收起筛选',exact:true}).click()
}

function createRouteEntry(repoRoot: string, fixture: LibraryFixture): string {
  const routePath = `/@fs/${repoRoot}/src/renderer/routes/Library.tsx`
  return `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import '/@fs/${repoRoot}/src/renderer/styles/globals.css'
import '/@fs/${repoRoot}/src/renderer/components/gallery/tokens.css'
import '/@fs/${repoRoot}/src/renderer/styles/app-design.css'

const rows = [
  {
    id: 'fixture-blue', title: 'Blue poster', file_name: 'blue.png',
    file_path: 'https://fixture.invalid/blue.svg', thumbnail_path: 'https://fixture.invalid/blue.svg',
    source_site_id: 'fixture', source_site_name: 'Fixture', source_page_url: 'https://fixture.invalid/blue',
    original_url: 'https://fixture.invalid/blue.svg', width: 320, height: 200, file_size: 100,
    file_type: 'SVG', dominant_color: '#336699', ai_caption: 'Blue fixture caption',
    ai_caption_is_user_edited: 0, ai_analysis_json: '', tags: [], created_at: '2026-09-08T00:00:00.000Z'
  },
  {
    id: 'fixture-red', title: 'Red cover', file_name: 'red.png',
    file_path: 'https://fixture.invalid/red.svg', thumbnail_path: 'https://fixture.invalid/red.svg',
    source_site_id: 'fixture', source_site_name: 'Fixture', source_page_url: 'https://fixture.invalid/red',
    original_url: 'https://fixture.invalid/red.svg', width: 320, height: 200, file_size: 100,
    file_type: 'SVG', dominant_color: '#993333', ai_caption: 'Red fixture caption',
    ai_caption_is_user_edited: 0, ai_analysis_json: '', tags: [], created_at: '2026-09-07T00:00:00.000Z'
  }
]

const supplied = ${JSON.stringify(fixture.assets ?? null)}
if (supplied) {
  const template = rows[0]
  rows.splice(0, rows.length, ...supplied.map(asset=>({...template,...asset})))
}
const projections = () => rows.map(r=>({id:r.id,revision:(r as any).revision??'rev:1',title:r.title,fileName:r.file_name,fileType:r.file_type,
  width:r.width,height:r.height,fileSize:r.file_size,thumbnailRef:r.id,createdAt:r.created_at,
  aiCaption:r.ai_caption,aiCaptionIsUserEdited:Boolean(r.ai_caption_is_user_edited),tags:r.tags,tagAliases:[],sourceSiteId:r.source_site_id}))
const qa = { rows, trashReads: 0, calls: [] as unknown[], searches: [] as any[], listeners: {} as Record<string, (value: any) => unknown>,
  projection: {state:'ready',identity:'qa-library',generation:'qa-generation'} as any,
  inspect: () => Promise.resolve(qa.projection) }
const filters = {sessionToken:'fixture-session',schemaVersion:17,filters:[] as any[]}
const savedBooks=new Map<string,unknown>()
const smart = {filters,receipts:new Map(),lose:true,worded:false,nextWrite:null as null|'drop-before-host'|'fail-after-commit',pageSize:0,assetTags:{} as Record<string,any[]>,reads:[] as any[],writes:[] as any[],drafts:[] as any[],releasedGrants:[] as string[]}
const subscribers = new Map<string, Set<(value: any) => unknown>>()
const listen = (name: string) => (callback: (value: any) => unknown) => {
  const group=subscribers.get(name)??new Set();subscribers.set(name,group);group.add(callback)
  qa.listeners[name]=(value:any)=>Promise.all([...group].map(cb=>cb(value)))
  return () => { group.delete(callback) }
}
const settings = {
  ...(${Boolean(fixture.withSettings)}?{libraryPath:'Fixture/Initial'}:{}),
  selectedPromptModelId: '', promptReverseTemplates: [], aiBackends: [],
  promptReverseSettings: {
    backendMode: 'llama-openai', selectedExternalModel: '', selectedExternalBackendId: '',
    maxNewTokens: 256, maxImageSize: 1024, temperature: 0.6, topP: 0.9
  }
}
;(window as any).damClient = {
  connectionState: () => ({connected:true,reconciling:false}),
  onConnectionChanged: listen('connection'), onWorkspaceChanged: listen('workspace'),
  onSettingsChanged: listen('settings'), onNavigate: listen('navigate'),
  onDraftsChanged: listen('drafts'),
  drafts: {list:async()=>[],put:async(d:any)=>{smart.drafts.push(d);return {}},remove:async()=>{}},
  transitions:${Boolean(fixture.withSmartFilters)}?{ready:async()=>{},pending:async()=>null,onState:listen('transition'),onFlush:listen('flush'),acknowledge:async()=>{},onReview:()=>()=>{}}:undefined,
  onReconcile: () => () => {},
  library: {
    format:async()=>({success:true,value:{libraryIdentity:'qa-library',generation:'qa-generation',outdated:false}}),
    ...(${Boolean(fixture.withSettings)}?{trashList:async()=>[{id:'discarded-'+(++qa.trashReads),revision:1}]}:{}),
    smartFilters:async(input:any)=>{smart.reads.push(input);return {success:true,value:structuredClone({...filters,receipt:smart.receipts.get(input.requestId)})}},
    saveSmartFilter:async(request:any)=>{
      smart.writes.push(request)
      if(${Boolean(fixture.withSmartFilters)}&&smart.nextWrite==='drop-before-host'){smart.nextWrite=null;throw Error('connection interrupted before host')}
      const c=request.command,id=c.id||'filter:'+smart.writes.length,prior=filters.filters.find(v=>v.id===id)
      if(c.kind!=='create'&&prior?.revision!==c.expectedRevision)return {success:false,code:'smart-filter-conflict',error:'智能筛选已变化。'}
      if(prior&&!prior.criteria&&c.kind==='save')return {success:false,code:'smart-filter-paused',error:'不能覆盖其它版本保存的定义，请使用兼容版本。'}
      const revision=(prior?.revision||0)+1
      filters.filters=filters.filters.filter(v=>v.id!==id)
      if(c.kind!=='delete')filters.filters.push({name:c.name,id,revision,criteria:c.criteria})
      const receipt={requestId:request.requestId,kind:c.kind,id,revision}
      smart.receipts.set(request.requestId,receipt)
      if(${Boolean(fixture.withSmartFilters)}&&smart.nextWrite==='fail-after-commit'){smart.nextWrite=null;return {success:false,code:'LIBRARY_OPERATION_FAILED',error:'The Active Library operation failed.'}}
      if(smart.lose){smart.lose=false;throw Error('connection interrupted after commit')}
      return {success:true,value:structuredClone({...filters,receipt})}
    },
    organizationRead: async()=>({success:true,value:{folders:[],revision:0,sessionToken:'fixture-session',requiresUpgrade:false}}),
    inspect: () => qa.inspect(), close: async () => { qa.projection={state:'closed',identity:null,generation:null};return {success:true} }, notebookRead: async ({assetId}:any) => ({success:true,value:savedBooks.get(assetId)??{book:{pages:[],active:null},revision:0,sessionToken:'qa-session',sourceRef:'preview:qa',requiresUpgrade:false}}),
    notebookSave: async (request:any) => {
      const value={book:request.book,revision:request.expectedRevision+1,sessionToken:request.sessionToken,sourceRef:request.sourceRef,requiresUpgrade:false}
      savedBooks.set(request.assetId,value)
      return {success:true,value}
    } },
  retrieval:${Boolean(fixture.withSmartFilters)}?{
    coverage:async()=>({state:'ready',spaceId:'a'.repeat(64),selectedSpaceId:'a'.repeat(64),indexed:rows.length,total:rows.length,indexGeneration:'g1',error:null,jobs:[]}),
    selectFile:async()=>({grant:'query-file:11111111-1111-4111-8111-111111111111',name:'external-ref.png',bytes:1024,expiresAt:Date.now()+60_000,inputSha256:'b'.repeat(64)}),
    cancelSelection:async()=>{},
    releaseFile:async(grant:string)=>{smart.releasedGrants.push(grant)},
    query:async(request:any)=>{
      if(smart.worded&&request.mode==='hybrid'){
        const page=await (window as any).damClient.searchAssetsPage(request)
        return {...page,mode:request.mode,notice:null,coverage:{state:'ready',spaceId:'a'.repeat(64),selectedSpaceId:'a'.repeat(64),indexed:rows.length,total:rows.length,indexGeneration:'g1',error:null,jobs:[]}}
      }
      qa.searches.push({...request,time:performance.now()})
      return {matches:projections().map(asset=>({asset,explanation:null})),total:rows.length,nextCursor:null,
        index:{state:'ready',indexed:rows.length,total:rows.length},mode:request.mode,
        coverage:{state:'ready',spaceId:'a'.repeat(64),selectedSpaceId:'a'.repeat(64),indexed:rows.length,total:rows.length,indexGeneration:'g1',error:null,jobs:[]},notice:null}
    },
    cancel:async()=>{}
  }:{coverage:async()=>null},
  retrievalModels:{read:async()=>({entries:[]})},
  imageTools: { onSaved: listen('tools') },
  assetOcr: { onChanged: listen('ocr'), read: async()=>({ok:false,error:'Synthetic OCR unavailable'}), status: async()=>({ok:false,error:'Synthetic OCR unavailable'}) },
  visualAi: { onChanged: listen('ai'), backends: async()=>({ok:true,value:[]}), results: async()=>({ok:true,value:[]}) },
  listAssets: async (request: unknown) => { qa.calls.push(request); return qa.rows },
  mediaUrl: (url:string) => ${Boolean(fixture.withFocusMedia)}&&url.startsWith('dam-workmedia://focus/')?url.replace('dam-workmedia://focus/','/media/focus/'):rows.find(row=>url.includes(row.id))?.thumbnail_path||'',
  readSearchAssets: async ({ids}:any) => projections().filter(row=>ids.includes(row.id)),
  searchAssetsPage: async (request:any) => {
    if (request.retainSnapshot === false) qa.calls.push(request)
    else qa.searches.push({...request,time:performance.now()})
    if (request.smartFilter) {
      const saved = filters.filters.find(v => v.id === request.smartFilter.id)
      if (!saved || saved.revision !== request.smartFilter.revision) throw Error('smart-filter-conflict')
      if (!saved.criteria || saved.problem) throw Error('smart-filter-paused')
      if (${Boolean(fixture.withSmartFilters)} && JSON.stringify(request.tagQueries ?? []) !== JSON.stringify(saved.criteria.tagQueries ?? [])) throw Error('smart-filter-paused')
    }
    if(request.query==='expire'){
      if(request.cursor)throw Error('ASSET_SEARCH_CURSOR_EXPIRED')
      const times=qa.searches.filter(r=>r.query==='expire'&&!r.cursor).length
      return {matches:[{asset:projections()[times===1?0:1],explanation:null}],total:2,nextCursor:times===1?'expired':null,index:{state:'ready'}}
    }
    const matches=projections().filter(row=>(supplied ? row.title+' '+row.aiCaption : row.title).toLowerCase().includes(request.query.toLowerCase())
      && (!${Boolean(fixture.withSmartFilters)} || !(request.tagQueries?.length) || request.tagQueries.every((q:string)=>!q.startsWith('tag:')||row.tags.includes(q.slice(4)))))
      .map(asset=>({asset,explanation:null}))
    if(request.query==='old') await new Promise(resolve=>setTimeout(resolve,400))
    if(${Boolean(fixture.withSmartFilters)} && smart.pageSize>0){
      const offset=request.cursor?Number(String(request.cursor).replace('page:',''))||0:0
      const slice=matches.slice(offset,offset+smart.pageSize)
      const next=offset+smart.pageSize<matches.length?'page:'+(offset+smart.pageSize):null
      return {matches:slice,total:matches.length,nextCursor:next,index:{state:'ready',indexed:rows.length,total:rows.length}}
    }
    return {matches,total:matches.length,nextCursor:null,index:{state:'ready',indexed:rows.length,total:rows.length}}
  },
  tagList: async () => ({ success: true, tags: [] }),
  assetTagListByAsset: ${Boolean(fixture.withSmartFilters)} ? async (assetId: string) => ({ success: true, relations: smart.assetTags[assetId] ?? [] }) : async () => ({ success: true, relations: [] }),
  onAiTaskSynced: () => () => {},
  settingsLoad: async () => settings,
  aiModelList: async () => [],
  llamaRuntimeListLocalModels: async () => [],
  assetsGetCustomCategory: async () => ({ success: false }),
  aiRoutingPreview: async () => ({ success: false }),
  updateAssetCaption: async () => ({ success: true }),
  resetAssetCaptionEdited: async () => ({ success: true }),
  assetsSaveCustomCategory: async () => ({ success: true }),
  showItemInFolder: () => {}
}

const { useAssetStore } = await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/stores/asset.store.ts`)})
const { default: Library } = await import(${JSON.stringify(routePath)})
const { default: AppShell } = await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/components/layout/AppShell.tsx`)})
const { useLibraryViewStore } = await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/stores/library-view.store.ts`)})
const App = ${Boolean(fixture.withSettings)}?(await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/App.tsx`)})).default:null
const {readCanvasSession} = await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/components/library/canvas/canvas-session.ts`)})
;(window as any).__libraryQA = { store: useAssetStore, view: useLibraryViewStore, qa, smart, readCanvasSession }
createRoot(document.getElementById('root')!).render(App?React.createElement(App):React.createElement(MemoryRouter, {initialEntries:['/library']},
  React.createElement(Routes, null, React.createElement(Route, {element:React.createElement(AppShell)},
    React.createElement(Route, {path:'/library',element:React.createElement(Library)})))))
`
}

export async function withLibraryRoute(exercise: (page: Page) => Promise<void>, fixture: LibraryFixture = {}) {
  const repoRoot = process.cwd()
  const tempRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-library-keyboard-real-')))
  await fs.writeFile(path.join(tempRoot, 'index.html'), '<!doctype html><html lang="zh-CN" class="app-design"><body><div id="root" style="height:100vh"></div><script type="module" src="/entry.tsx"></script></body></html>')
  await fs.writeFile(path.join(tempRoot, 'entry.tsx'), createRouteEntry(repoRoot, fixture))
  await fs.symlink(path.join(repoRoot, 'node_modules'), path.join(tempRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')

  const require = createRequire(path.join(repoRoot, 'package.json'))
  const vitePackage = require.resolve('vite/package.json')
  const { createServer } = await import(pathToFileURL(path.join(path.dirname(vitePackage), 'dist/node/index.js')).href)
  const server = await createServer({
    configFile: false,
    plugins:fixture.compareDelivery?[textFirstTrial()]:[],
    root: tempRoot,
    cacheDir: path.join(tempRoot, 'vite-cache'),
    logLevel: 'error',
    resolve: { dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [tempRoot, repoRoot] } }
  })
  await server.listen()
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  let browser: Browser | undefined
  const pageErrors: string[] = []
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] })
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } })
    await context.route('**/*', (route) => {
      const requestUrl = new URL(route.request().url())
      if (requestUrl.origin === url) {
        if (fixture.media && (requestUrl.pathname.startsWith('/media/active/') || fixture.withFocusMedia && requestUrl.pathname.startsWith('/media/focus/'))) return fixture.media(route)
        return route.continue()
      }
      if (requestUrl.hostname === 'fixture.invalid') {
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#94a3b8"/></svg>' })
      }
      return route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`)
    })
    const response = await page.goto(url)
    assert.ok(response?.ok(), `Vite harness index did not load: ${response?.status()}`)
    // The first page of a run also compiles the app, which may take longer than any step the test itself times.
    await page.locator('#root > *').first().waitFor({ state: 'attached', timeout: 30000 })

    await exercise(page)
    assert.deepEqual(pageErrors, [], 'Real Library route must not emit page errors')
    await context.close()

  } catch (error) {
    throw new Error('Library route failed. ' + pageErrors.join(' '), { cause: error })
  } finally {
    await browser?.close().catch(() => undefined)
    await server.close()
    await fs.rm(tempRoot, {recursive:true,force:true})
  }
}
