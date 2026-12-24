import {verifyBackground} from './verify-background-path.mjs'
import {verifyTranscription} from './verify-transcription-path.mjs'
import fs from 'node:fs/promises'
import {createHash} from 'node:crypto'
import http from 'node:http'
import {once} from 'node:events'
import {join} from 'node:path'
import sharp from 'sharp'

export async function verifyOrganization({transcription=false,background=false,desktop,web,home,library,restartWorkspace,begin,proof,record,
  visible,hidden,button,region,link,textbox,role,exact,digest,requireThat}){
  const model=transcription?'fixture-print':'fixture-tags'
  const images=[]
  let badRequest=false
  const serve=http.createServer(async(req,res)=>{
    try{
      if(req.method==='GET'&&req.url==='/v1/models'){
        res.setHeader('Content-Type','application/json')
        res.end(JSON.stringify({data:[{id:model}]}))
        return
      }
      requireThat(req.method==='POST'&&req.url==='/v1/chat/completions','Unexpected call')
      let text=''
      for await(const part of req){
        text+=part
        requireThat(text.length<8*1024*1024,'Unexpected body size')
      }
      const body=JSON.parse(text)
      requireThat(body.model===model&&body.messages[0].content.includes(transcription?'视觉设计师':'标签助手'),'Unexpected task')
      const parts=body.messages[1].content.filter(entry=>entry.type==='image_url')
      requireThat(parts.length===1&&/^data:image\/(png|jpeg|webp);base64,/.test(parts[0].image_url.url),'Expected one preview')
      const bytes=Buffer.from(parts[0].image_url.url.split(',')[1],'base64')
      const {width,height}=await sharp(bytes,{limitInputPixels:4096**2}).metadata()
      const [r,g,b]=await sharp(bytes).resize(1,1).removeAlpha().raw().toBuffer()
      requireThat(width<2048&&height<1536&&width*3===height*4&&r<80&&g>100&&b>130,'Unexpected image')
      if(background)requireThat(Math.abs(r-19)<=4,'A historical or paused image was sent')
      images.push({width,height,sha256:createHash('sha256').update(bytes).digest('hex')})
      const tags=['蓝绿色','窗景','秋叶','几何']
      const data=transcription?{caption:'蓝绿色平面海报',tags:['蓝绿色'],prompt:'Flat turquoise poster',ocrText:'JULV'}:{tags}
      const response={choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(data)}}]}
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(response))
    }catch{
      badRequest=true;res.writeHead(400);res.end()
    }
  })
  serve.listen(0,'127.0.0.1')
  await once(serve,'listening')
  const address='http://127.0.0.1:'+serve.address().port+'/v1'
  for(const [label,page] of [['application',desktop],['browser',web]]){
    page.on('crash',()=>record(label+' crashed'))
    page.on('dialog',async modal=>{record(label+' native dialog',{kind:modal.type()});await modal.dismiss()})
  }
  const source=join(home,'studio','Lagoon.png')
  const count=async(page,n)=>visible(exact(region(page,'检索状态'),'已显示 '+n+'/'+n))
  const close=async page=>{
    const action=button(page,'关闭素材详情')
    if(await action.isVisible())await action.click()
  }
  const details=page=>region(page,'素材详细分析')
  const inspect=async page=>{
    await close(page)
    await button(page,'重新查询').click()
    await count(page,1)
    await button(page,'查看 Lagoon').click()
    await visible(details(page))
  }
  const control=(page,name)=>button(details(page),name)
  const newRun=async(page,expected)=>{
    begin('T20 · prepare the local tag request and check cancellation')
    await inspect(page)
    await exact(details(page),'AI 分析与提示词反推').click()
    const panel=region(page,'AI 分析与反推')
    await role(panel,'combobox','分析模型服务').selectOption({label:'合成标签服务 · 本机端口'})
    await button(panel,'保存独立标签任务').click()
    await button(panel,'确认保存任务').click()
    await button(panel,'分析标签').click()
    const review=region(panel,'确认标签执行范围')
    await visible(review)
    await button(review,'取消运行').click()
    await hidden(review)
    requireThat(images.length===expected-1&&!badRequest,'Unapproved or unexpected inference request')
    await button(panel,'分析标签').click()
    await visible(review)
    begin('T20 · process a controlled preview on the owned loopback service')
    await button(review,'确认运行标签').click()
    await hidden(review)
    await exact(panel,'标签已保存').waitFor({timeout:35000})
    await button(panel,'确认 AI 标签 几何').waitFor({timeout:35000})
    requireThat(images.length===expected&&!badRequest,'Expected exactly one physical call')
    await exact(details(page),'AI 分析与提示词反推').click()
    await visible(control(page,'确认 AI 标签 几何'))
    await proof(page,'pending-'+expected)
  }
  const check=async(page,label)=>{
    await inspect(page)
    await visible(control(page,'确认 AI 标签 几何'))
    for(const tag of ['蓝绿色','窗景','秋叶'])await hidden(control(page,'确认 AI 标签 '+tag))
    await close(page)
    const query=textbox(page,'搜索素材')
    for (const tag of ['蓝绿色','叶片']){
      await query.fill(tag)
      const hit=page.getByRole('article').filter({hasText:'标签：'+tag})
      await visible(hit)
      await count(page,1)
      await proof(page,label+'-manual-'+(tag==='叶片'?'correction':'confirmed'))
    }
    for(const term of ['窗景','秋叶']){
      await query.fill(term)
      await count(page,0)
    }
    await query.fill('')
    await count(page,1)
    await button(page,'文件夹').click()
    const remaining=button(page,'打开文件夹 几何')
    await visible(remaining)
    await visible(button(page,'打开文件夹 蓝绿色'))
    await visible(button(page,'打开文件夹 标签待确认'))
    for(const hiddenLabel of ['窗景','秋叶','叶片'])await hidden(button(page,'打开文件夹 '+hiddenLabel))
    const image=remaining.locator('img')
    await image.scrollIntoViewIfNeeded()
    requireThat(await image.evaluate(async img=>{await img.decode();return img.naturalWidth>0}),'Missing AI folder cover')
    await proof(page,label+'-directory')
    await remaining.press('Enter')
    await count(page,1)
    await visible(button(page,'查看 Lagoon'))
    await visible(page.getByText('AI 按标签自动归类',{exact:true}))
    await button(page,'全部').click()
    await count(page,1)
  }
  try {
    begin('T20 · create an isolated library and copy a synthetic image')
    await fs.mkdir(join(home,'studio'));await fs.mkdir(library)
    const sample=sharp({create:{width:2048,height:1536,channels:3,background:'#217999'}})
    if(transcription){
      const mark='<svg width="800" height="320" xmlns="http://www.w3.org/2000/svg"><path stroke="white" stroke-width="24" fill="none" d="M175 40V190Q175 280 110 280T40 210 M245 40V208Q245 280 310 280T375 208V40 M450 40V280H585 M610 40L680 150L750 40M680 150V280"/></svg>'
      sample.composite([{input:Buffer.from(mark)}])
    }
    await sample.png().toFile(source)
    const original=await digest(source)
    await button(desktop,'创建素材库').click()
    await button(desktop,'打开文件夹 library').click()
    await button(desktop,'选择此文件夹').click()
    await button(desktop,'确认创建并打开').click()
    await visible(region(desktop,'素材库为空'))
    await button(desktop,'添加素材').first().click()
    await button(desktop,'打开文件夹 studio').click()
    await button(desktop,'Lagoon.png').click()
    await button(desktop,'选择文件').click()
    await button(desktop,'确认复制并收录').click()
    await visible(exact(desktop,'已收录 1 个素材，来源文件已保留。'))
    await button(desktop,'关闭资料库管理').click()
    await count(desktop,1)
    begin('T20 · desktop settings after import')
    await link(desktop,'打开设置').click()
    await visible(link(desktop,'返回素材工作区'))
    await button(desktop,'AI 与模型').click()
    await visible(region(desktop,'连接与账号'))
    await visible(button(desktop,'连接本机服务'))
    await link(desktop,'返回素材工作区').click()
    begin('T20 · configure only the owned synthetic service through Settings')
    await link(web,'打开设置').click()
    await visible(link(web,'返回素材工作区'))
    await button(web,'AI 与模型').click()
    await visible(region(web,'连接与账号'))
    record('browser can open the model panel after import')
    await button(web,'连接本机服务').click()
    const form=region(web,'编辑模型连接')
    await textbox(form,'连接名称').fill(transcription?'合成文字服务':'合成标签服务')
    await textbox(form,'服务地址').fill(address)
    await form.getByLabel('模型名称',{exact:true}).fill(model)
    await role(form,'combobox','Pi 处理位置').selectOption('local-service')
    await button(form,'高级连接选项').click()
    await form.getByLabel('执行接口').selectOption('legacy')
    await button(form,'保存连接').click()
    await hidden(button(form,'取消修改'))
    await link(web,'返回素材工作区').click()
    requireThat(!images.length&&!badRequest,'Unexpected preapproval request')
    if(background){
      const managed=await verifyBackground({desktop,web,home,library,restartWorkspace,begin,proof,record,
        visible,hidden,button,region,link,textbox,role,exact,digest,requireThat,model,images,count,inspectService:()=>!badRequest})
      requireThat(managed.length===3&&managed.includes(original)&&await digest(source)===original,'Pre-existing source changed')
      requireThat(!badRequest&&images.length===1,'Unexpected call count after reopening')
      record('three intact originals and one controlled tag preview',{original,images})
      return
    }
    if(transcription){
      await verifyTranscription({desktop,web,restartWorkspace,begin,proof,record,visible,hidden,button,region,link,textbox,role,
        exact,requireThat,inspect,details,close,count,images})
      const files=(await fs.readdir(join(library,'Originals'),{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
      requireThat(files.length===1&&await digest(join(files[0].parentPath,files[0].name))===original&&await digest(source)===original,'Changed source')
      requireThat(!badRequest&&images.length===1&&images[0].sha256!==original,'Unexpected data scope or request count')
      record('one synthetic legacy transcription, source unchanged',{original,images})
      return
    }
    await newRun(desktop,1)
    begin('T20 · confirm, correct and reject from the browser')
    await close(desktop)
    await inspect(web)
    await control(web,'确认 AI 标签 蓝绿色').click()
    await hidden(control(web,'确认 AI 标签 蓝绿色'))
    const size=web.viewportSize()
    await web.setViewportSize({width:720,height:620})
    await control(web,'修正 AI 标签 秋叶').press('Enter')
    await textbox(web,'修正后的标签').fill('叶片')
    await web.keyboard.press('Enter')
    const review=region(web,'确认保存标签选择')
    await visible(review.getByText(/v11/))
    const active=async locator=>{
      requireThat(await locator.evaluate(el=>{
        const r=el.getBoundingClientRect()
        const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
        return document.activeElement===el&&r.width>=24&&r.height>=24&&r.left>=0&&r.right<=innerWidth&&
          r.top>=0&&r.bottom<=innerHeight&&el.contains(hit)
      }),'Tag review lost keyboard focus or was obscured')
    }
    await active(button(review,'取消选择'))
    requireThat(await review.evaluate(el=>{
      const view=el.closest('.inspector-scroll').getBoundingClientRect()
      const r=el.getBoundingClientRect()
      const inspector=el.closest('aside').getBoundingClientRect()
      // On a narrow window the inspector covers the canvas, so its controls must be beside or underneath it.
      const clear=selector=>{
        const control=document.querySelector(selector),box=control?.getBoundingClientRect()
        return !box?.width||box.right<=inspector.left||!control.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
      }
      return r.top>=view.top-1&&r.bottom<=view.bottom+1&&clear('.floating-navigation')&&clear('.layout-slider')
    }),'Correction review clipped or crossed by canvas controls')
    requireThat(await button(web,'查看 Lagoon').count()===0,'Canvas behind the full-width inspector is still reachable')
    await proof(web,'review-correction')
    await web.keyboard.press('Enter')
    requireThat(await textbox(web,'修正后的标签').inputValue()==='叶片','Cancelled correction lost its draft')
    await button(web,'核对标签修正').click()
    await visible(button(review,'取消选择'))
    await web.keyboard.press('Tab')
    await active(button(review,'确认保存修正'))
    await web.keyboard.press('Enter')
    await hidden(control(web,'修正 AI 标签 秋叶'))
    await control(web,'拒绝 AI 标签 窗景').click()
    await hidden(control(web,'拒绝 AI 标签 窗景'))
    await proof(web,'decisions')
    await web.setViewportSize(size)
    begin('T20 · read manual and dynamic labels on desktop')
    await check(desktop,'other')
    await newRun(desktop,2)
    await close(desktop)
    begin('T20 · repeat the same family and verify manual decisions on the browser')
    await check(web,'rerun')
    await link(desktop,'资料库管理').click()
    await button(desktop,'关闭素材库').click()
    for(const page of [desktop,web])await visible(button(page,'重新打开上次素材库'))
    const next=await restartWorkspace()
    desktop=next.desktop;web=next.web
    begin('T20 · verify both clients after a full restart')
    await button(desktop,'打开已有素材库').click()
    await button(desktop,'打开文件夹 library').click()
    await button(desktop,'选择此文件夹').click()
    await count(desktop,1)
    await check(desktop,'reopened')
    await check(web,'reopened')
    const files=(await fs.readdir(join(library,'Originals'),{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
    requireThat(files.length===1&&await digest(join(files[0].parentPath,files[0].name))===original&&await digest(source)===original,'Changed managed or external source')
    requireThat(images.length===2&&images[0].sha256===images[1].sha256&&images[0].sha256!==original&&!badRequest,'Unexpected extra call or data scope')
    record('two synthetic tag responses, source unchanged',{original,images})
  }catch(error){
    const inspectStatus=async page=>{
      if(page.isClosed())return {closed:true}
      const view=await page.locator('body').ariaSnapshot().catch(()=>'')
      const markers=['打开设置','返回素材工作区','AI 与模型','连接本机服务','编辑模型连接','已保存','未保存修改','确认保存任务','确认运行标签','分析标签','正在处理','等待资源','任务已保存','生成失败','执行失败','不可用','尚未确认','重新查询','已收录','关闭资料库管理','修正 AI 标签','确认隐藏建议','尚未连接','保存失败','标签待确认','标签：叶片','几何','无结果','素材详细分析','已显示 1/1','已显示 0/0','当前标签建议','控制台']
      return {size:view.length,visible:markers.filter(x=>view.includes(x)),alerts:(view.match(/- alert/g)||[]).length}
    }
    record('visible controls at first divergence',{desktop:await inspectStatus(desktop),web:await inspectStatus(web)})
    throw error
  }finally{
    record('owned service diagnostics',{images,badRequest})
    serve.closeAllConnections()
    await new Promise(resolve=>serve.close(resolve))
  }
}
