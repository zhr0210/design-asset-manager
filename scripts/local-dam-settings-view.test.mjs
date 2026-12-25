// Actual Settings route + Settings store, with a synthetic WorkspaceClient CAS
// boundary and private Electron profile. This is isolated Renderer regression,
// not formal product Computer Use or real settings/profile acceptance.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {build} from 'esbuild'
import {_electron as electron} from 'playwright'

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-settings-view-')))
const profile=path.join(root,'profile'),fixture=path.join(root,'fixture.js')
await fs.mkdir(profile)
const sourceRoot=process.env.DAM_SETTINGS_VIEW_SOURCE_ROOT
const sourcePath='src/renderer/routes/Settings.tsx'
const source=await fs.readFile(sourceRoot?path.join(sourceRoot,sourcePath):sourcePath,'utf8')
console.log('Settings route '+(sourceRoot?'frozen-source-root':'working-tree')+' sha256='+createHash('sha256').update(source).digest('hex'))
console.log('Settings regression source sha256='+createHash('sha256').update(await fs.readFile(new URL(import.meta.url))).digest('hex'))
await build({absWorkingDir:process.cwd(),bundle:true,platform:'browser',format:'iife',outfile:fixture,logLevel:'silent',plugins:[{name:'actual-settings-caller-snapshot',setup(builder){builder.onLoad({filter:/routes[\\/]Settings\.tsx$/},args=>({contents:source,loader:'tsx',resolveDir:path.dirname(args.path)}))}}],stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
 import React from'react';import{createRoot}from'react-dom/client';
 import{createMemoryRouter,RouterProvider,Link}from'react-router-dom';
 import{installWorkspaceClient}from'./src/renderer/workspace-client';
 import{WorkspaceConnectionError}from'./src/shared/client/workspace-connection-error';
 import{hasTransientWorkspaceEdits}from'./src/renderer/workspace-edit-guards';
 import'./src/renderer/components/gallery/tokens.css';import'./src/renderer/components/gallery/gallery.css';
 const clone=value=>structuredClone(value),writes=[],selections=[];
 let pick=null,stored,defaults,loads=0,renderVersion=0,holdWrite=false,pendingWrite=false,releaseWrite=null,failNext=false,loseNextReply=false,failRead=false;
 installWorkspaceClient({
  settingsLoad:async()=>{loads++;if(failRead)throw new WorkspaceConnectionError('连接中断，操作结果尚未确认。请重新连接并检查保存结果，勿重复提交。');return clone(stored)},
  settingsSave:async(patch,expected)=>{
   writes.push({patch:clone(patch),expected:clone(expected)});
   if(holdWrite){pendingWrite=true;await new Promise(resolve=>releaseWrite=resolve);pendingWrite=false}
   if(failNext){failNext=false;throw Error('SYNTHETIC_SETTINGS_WRITE_FAILED')}
   for(const key of Object.keys(patch))if((stored[key]??null)!==expected[key])throw Error('SYNTHETIC_SETTINGS_CONFLICT');
   stored={...stored,...clone(patch)};
   if(loseNextReply){loseNextReply=false;throw new WorkspaceConnectionError('连接中断，操作结果尚未确认。请重新连接并检查保存结果，勿重复提交。')}
   return clone(stored);
  },
  settingsSelectFolder:async input=>{selections.push(clone(input));return pick?{canceled:false,path:pick}:{canceled:true}}
 });
 Promise.all([import('./src/renderer/routes/Settings'),import('./src/renderer/stores/settings.store')]).then(([component,store])=>{
  const Settings=component.default,useSettingsStore=store.useSettingsStore;
  defaults={...clone(useSettingsStore.getState().settings),libraryPath:'Synthetic/Library/Base',modelRootDir:'Synthetic/Models/Base'};
  stored=clone(defaults);
  const app=createRoot(document.getElementById('root'));
  function App(){
   const [router]=React.useState(()=>createMemoryRouter([
    {path:'/settings',element:<Settings/>},
    {path:'/library',element:<main><h1>Fixture workspace</h1><Link to='/settings?section=library'>重新打开设置</Link></main>}
   ],{initialEntries:['/settings?section=library']}))
   return <RouterProvider router={router}/>
  }
  window.fixture={pick:value=>{pick=value},inspect:()=>clone({stored,writes,selections,loads,pendingWrite,editing:hasTransientWorkspaceEdits(),settings:useSettingsStore.getState().settings}),
   remote:async(patch,notify=true)=>{stored={...stored,...clone(patch)};if(notify)await useSettingsStore.getState().loadSettings()},
   offline:value=>{failRead=value},hold:()=>{holdWrite=true},release:()=>{holdWrite=false;releaseWrite?.();releaseWrite=null},fail:()=>{failNext=true},loseReply:(failFollowingRead=false)=>{loseNextReply=true;failRead=failFollowingRead},
   reset:async()=>{app.render(null);await new Promise(resolve=>setTimeout(resolve,0));pick=null;stored=clone(defaults);writes.length=0;selections.length=0;loads=0;holdWrite=false;pendingWrite=false;releaseWrite=null;failNext=false;loseNextReply=false;failRead=false;useSettingsStore.setState({settings:clone(defaults),readState:undefined});app.render(<App key={++renderVersion}/>)}
  };
 });
`}})
await fs.writeFile(path.join(root,'index.html'),`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'"><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script>`)
await fs.writeFile(path.join(root,'main.cjs'),`
 const{app,BrowserWindow,session}=require('electron'),fs=require('node:fs');
 for(const name of ['userData','sessionData','logs','crashDumps']){const directory=${JSON.stringify(profile)}+'/'+name;fs.mkdirSync(directory,{recursive:true});app.setPath(name,directory)}
 app.whenReady().then(()=>{session.defaultSession.webRequest.onBeforeRequest((request,done)=>done({cancel:!request.url.startsWith('file:')}));const window=new BrowserWindow({show:false,width:1280,height:1100,webPreferences:{contextIsolation:true,nodeIntegration:false}});window.loadFile(${JSON.stringify(path.join(root,'index.html'))})});app.on('window-all-closed',()=>app.quit());
`)
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('DAM_')&&!['ELECTRON_RUN_AS_NODE','ELECTRON_RENDERER_URL','NODE_OPTIONS'].includes(key)))
const app=await electron.launch({args:[path.join(root,'main.cjs')],env})
try{
 const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(6000);page.on('pageerror',error=>errors.push(error.message));await page.waitForFunction(()=>Boolean(window.fixture))
 const choose=page.getByRole('button',{name:'选择文件夹',exact:true})
 const inspect=()=>page.evaluate(()=>window.fixture.inspect())
 const pathShown=value=>page.getByText('Synthetic/Library/'+value,{exact:true}).waitFor()
 const select=async value=>{await page.evaluate(v=>window.fixture.pick(v?'Synthetic/Library/'+v:null),value);await choose.click()}
 const reset=async()=>{await page.evaluate(()=>window.fixture.reset());await pathShown('Base');await page.waitForFunction(()=>window.fixture.inspect().loads===1&&!window.fixture.inspect().editing)}
 await test('clean preferences follow remote saves, cancelled and unchanged picks do not write',async()=>{
  await reset(); await page.evaluate(()=>window.fixture.remote({libraryPath:'Synthetic/Library/Remote',concurrency:6,delayInterval:2.5}))
  await pathShown('Remote');await select(null);await select('Remote')
  const state=await inspect()
  assert.deepEqual(state.selections,[{defaultPath:'Synthetic/Library/Remote'},{defaultPath:'Synthetic/Library/Remote'}])
  assert.deepEqual(state.writes,[]);assert.equal(state.editing,false)
  assert.equal(await page.getByRole('button',{name:'保存偏好'}).count(),0)
 })
 await test('a missed peer save blocks the stale choice, reloads the peer value and requires a fresh pick',async()=>{
  await reset();await page.evaluate(()=>window.fixture.remote({libraryPath:'Synthetic/Library/Remote',concurrency:6,delayInterval:2.5},false))
  await select('Local');await pathShown('Remote')
  await page.getByRole('alert').filter({hasText:'另一窗口'}).waitFor()
  assert.equal((await inspect()).stored.libraryPath,'Synthetic/Library/Remote')
  await select('Local');await pathShown('Local')
  const state=await inspect()
  assert.deepEqual(state.writes,['Base','Remote'].map(name=>({patch:{libraryPath:'Synthetic/Library/Local'},expected:{libraryPath:'Synthetic/Library/'+name}})))
  assert.equal(state.stored.concurrency,6);assert.equal(state.stored.delayInterval,2.5)
  assert.equal(state.stored.modelRootDir,'Synthetic/Models/Base');assert.equal(state.editing,false)
 })
 await test('failed choice rolls back and can be selected again',async()=>{
  await reset();await page.evaluate(()=>window.fixture.fail());await select('Local')
  await page.getByRole('alert').waitFor();await pathShown('Base')
  assert.equal((await inspect()).stored.libraryPath,'Synthetic/Library/Base')
  await select('Local');await pathShown('Local');assert.equal((await inspect()).writes.length,2)
 })
 await test('saving prevents overlapping writes and navigation, the next choice uses the saved base',async()=>{
  await reset();await page.evaluate(()=>window.fixture.hold());await select('Submitted');await page.waitForFunction(()=>window.fixture.inspect().pendingWrite)
  assert.ok(await choose.isDisabled());assert.equal((await inspect()).editing,true)
  await page.getByRole('link',{name:'返回素材工作区'}).dispatchEvent('click')
  assert.ok(await choose.isVisible())
  await page.evaluate(()=>window.fixture.release());await page.waitForFunction(()=>!window.fixture.inspect().editing)
  await select('LaterInput');await pathShown('LaterInput')
  const final=await inspect();assert.deepEqual(final.writes[1],{patch:{libraryPath:'Synthetic/Library/LaterInput'},expected:{libraryPath:'Synthetic/Library/Submitted'}})
  assert.equal(final.stored.libraryPath,'Synthetic/Library/LaterInput')
 })
 for(const failedRead of [false,true])await test('lost save reply does not replay, following read failure='+failedRead,async()=>{
  await reset();await page.evaluate(failed=>window.fixture.loseReply(failed),failedRead)
  await select('CommittedBeforeLostResponse');await page.getByRole('alert').waitFor()
  const notice=await page.getByRole('alert').innerText();assert.match(notice,/操作结果尚未确认/);assert.match(notice,/检查保存结果，勿重复提交/)
  assert.equal((await inspect()).stored.libraryPath,'Synthetic/Library/CommittedBeforeLostResponse')
  if(failedRead){
   assert.equal(await choose.count(),0)
   await page.evaluate(()=>window.fixture.offline(false))
   await page.getByRole('button',{name:'重试'}).click()
  }
  await pathShown('CommittedBeforeLostResponse')
  await page.getByRole('link',{name:'返回素材工作区',exact:true}).click()
  await page.getByRole('link',{name:'重新打开设置',exact:true}).click()
  await pathShown('CommittedBeforeLostResponse');assert.equal((await inspect()).writes.length,1)
 })
 assert.deepEqual(errors,[],'isolated Settings route must not emit React/runtime errors')
}finally{await app.close();await fs.rm(root,{recursive:true,force:true})}
