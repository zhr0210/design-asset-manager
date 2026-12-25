import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { _electron as electron } from 'playwright'

// Isolated renderer regression: no real profile, model, network or library.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dam-visual-selection-'))
let app
try {
  const bundle = await build({
    stdin: {
      contents: `
        import React, {useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import Panel from './src/renderer/components/asset/VisualAiPanel';
        import {DedicatedOcrPanel} from './src/renderer/components/library/canvas/DedicatedOcrPanel';
        import Basic from './src/renderer/components/asset/BasicAnalysisPanel';
        window.calls=[];
        window.locationForReview='local'
        const backends=async()=>({ok:true,value:[{id:'local',name:'本机',defaultModel:'local',location:'local',taskModels:{reverse:'local'}}]})
        const api={
          backends,
          results:async()=>({ok:true,value:[]}),
          captions:async()=>({ok:true,value:[]}),
          attempts:async()=>({ok:true,value:{sessionToken:'fixture',items:[]}}),
          prepare:async input=>{
            const destination=window.locationForReview;
            window.calls.push(['prepare',destination,input.assetIds]);
            return {ok:true,value:{receipt:'receipt-'+destination,destination,requiresUpgrade:false,
              notice:'受控预览 v14',backendName:'云端示例',serviceNames:['云端示例'],assets:[{id:'asset'}]}}
          },
          run:async receipt=>{window.calls.push(['run',receipt]);return {ok:true,value:{id:'running',items:[],state:'running'}}},
          inspect:async()=>({ok:true,value:{id:'running',items:[],state:'running'}}),
          cancel:async id=>{window.calls.push(['stop',id]);return{ok:true,value:{id,items:[],state:'cancelled'}}},
          discardReview:async()=>({ok:true}),discard:async()=>({ok:true})
        }
        let job=null
        const assetOcr={...api,read:async()=>({ok:true,value:{revision:0,editedText:null}}),
          status:async()=>({ok:true,value:{job,configured:true}}),onChanged:()=>()=>{},
          prepare:async input=>{
            const plan=await api.prepare(input)
            return {ok:true,value:{...plan.value,runtimeLabel:'opaque',serviceName:'云端示例'}}
          },
          run:async receipt=>{const result=await api.run(receipt);job=result.value;return result},
          cancel:async()=>{const result=await api.cancel(job.id);job=result.value;return result}}
        window.damClient={visualAi:api,basicAnalysis:api,assetOcr};
        const props={scope:{libraryIdentity:'library',generation:'generation'},assetIds:['asset'],onConfigure(){}}
        function App(){return <><Panel {...props} target={{id:'asset',revision:'v',title:'sample'}}/><Basic {...props}/><DedicatedOcrPanel asset={{id:'asset',title:'sample'}} scope={{...props.scope,assetId:'asset'}}/></>}
        createRoot(document.getElementById('root')).render(<App/>);
      `,
      resolveDir: process.cwd(),
      loader: 'tsx'
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    outfile: path.join(root, 'bundle.js'),
    write: false,
    logLevel: 'silent'
  })
  await fs.writeFile(path.join(root, 'bundle.js'), bundle.outputFiles[0].contents)
  await fs.writeFile(path.join(root, 'index.html'), '<div id="root"></div><script src="bundle.js"></script>')
  await fs.writeFile(path.join(root, 'main.cjs'), `
    const {app,BrowserWindow}=require('electron');
    for(const name of ['userData','sessionData','logs','crashDumps'])app.setPath(name,${JSON.stringify(root)}+'/'+name);
    app.whenReady().then(()=>new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true}}).loadFile(${JSON.stringify(path.join(root, 'index.html'))}));
    app.on('window-all-closed',()=>app.quit());
  `)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !key.startsWith('DAM_') && !['NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL'].includes(key)))
  app = await electron.launch({ args: [path.join(root, 'main.cjs')], env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  const button=name=>page.getByRole('button',{name,exact:true})
  for(const [start,stop] of [['反推提示词','停止反推'],['生成标签和描述','停止分析'],['识别文字','停止识别']]){
    for(const location of ['local','own-host','external']){
      await test(start+' checks '+location+' before running and can stop',async()=>{
        await page.reload()
        await page.evaluate(place=>{window.locationForReview=place},location)
        await button(start).click()
        const calls=()=>page.evaluate(()=>window.calls)
        if(location==='external'){
          await page.getByText(/将把图片预览发送给 云端示例/).waitFor()
          assert.doesNotMatch(await page.locator('body').innerText(),/受控预览|v14|opaque/)
          assert.deepEqual(await calls(),[['prepare',location,['asset']]])
          await button(start==='识别文字'?'确认识别并保存':'同意发送').click()
        }
        await button(stop).waitFor()
        assert.deepEqual(await calls(),[['prepare',location,['asset']],['run','receipt-'+location]])
        await button(stop).click()
        await button(stop).waitFor({state:'hidden'})
        assert.deepEqual((await calls()).at(-1),['stop','running'])
      })
    }
  }
} finally {
  if (app) await app.close()
  const resolved = path.resolve(root)
  assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()))
  assert.ok(path.basename(resolved).startsWith('dam-visual-selection-'))
  await fs.rm(resolved, { recursive: true, force: true })
}
