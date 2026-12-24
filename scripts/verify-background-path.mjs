import fs from 'node:fs/promises'
import {join} from 'node:path'
import sharp from 'sharp'

export async function verifyBackground({desktop,web,home,library,restartWorkspace,begin,proof,record,
  visible,hidden,button,region,link,textbox,role,exact,digest,requireThat,model,images,count,inspectService}){
  const settings=async page=>{
    await link(page,'打开设置').click()
    await button(page,'AI 与模型').click()
    await link(page,'后台分析与资源').click()
    const panel=region(page,'后台基础分析计划')
    await visible(button(panel,'核对持续执行规则'))
    return panel
  }
  const checkbox=(panel,name)=>role(panel,'checkbox',name)
  const enable=panel=>checkbox(panel,'自动分析新入库素材')
  const service=panel=>role(panel,'combobox','后台模型服务')
  const name=panel=>textbox(panel,'后台模型名称')
  const leave=async page=>link(page,'返回素材工作区').click()
  const review=async panel=>{
    await button(panel,'核对持续执行规则').click()
    const confirmation=region(panel,'确认后台持续执行')
    await visible(confirmation)
    requireThat(await confirmation.evaluate(async el=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      const r=el.getBoundingClientRect()
      if(r.top<0||r.left<0||r.bottom>innerHeight||r.right>innerWidth)return false
      for(const row of [el,...el.querySelectorAll('p, button')]){
        const {left,top,width,height}=row.getBoundingClientRect()
        for(const dy of [4,height/2,height-4])for(const dx of [4,width/2,width-4]){
          if(!el.contains(document.elementFromPoint(left+dx,top+dy)))return false
        }
      }
      return el.querySelector('button')===document.activeElement
    }),'Review text or controls obscured, or keyboard focus did not move to cancel')
    return confirmation
  }
  const saved=async(panel,active)=>{
    await visible(panel.getByText(active?/后台持续执行已启用/:/后台持续执行已暂停/))
    await service(panel).getByRole('option',{name:'合成标签服务 · 本机'}).waitFor({state:'attached'})
    requireThat(await enable(panel).isChecked()===active,'Activation did not match the stored rule')
    requireThat(await name(panel).inputValue()===model,'Stored model not restored')
    requireThat(await service(panel).locator('option:checked').innerText()==='合成标签服务 · 本机','Selected service not restored')
    requireThat(await checkbox(panel,'标签').isChecked() &&
      !(await checkbox(panel,'短描述').isChecked()) && !(await checkbox(panel,'OCR').isChecked()),'Other capabilities were implicitly selected')
  }
  const files=[]
  const add=async (title,color,total)=>{
    const file=join(home,'studio',title+'.png')
    await sharp({create:{width:2048,height:1536,channels:3,background:color}}).png().toFile(file)
    files.push([file,await digest(file)])
    await button(desktop,'添加素材').first().click()
    await button(desktop,'打开文件夹 studio').click()
    await button(desktop,title+'.png').click()
    await button(desktop,'选择文件').click()
    await button(desktop,'确认复制并收录').click()
    await visible(exact(desktop,'已收录 1 个素材，来源文件已保留。'))
    await button(desktop,'关闭资料库管理').click()
    await count(desktop,total)
  }
  begin('#48 · explicitly choose only automatic tag suggestions')
  let panel=await settings(desktop)
  requireThat(!await enable(panel).isChecked()&&!await name(panel).inputValue()&&!await service(panel).inputValue(),'New library selected a model or enabled execution')
  for(const capability of ['标签','短描述','OCR'])requireThat(!await checkbox(panel,capability).isChecked(),'New library selected '+capability)
  await enable(panel).check()
  await checkbox(panel,'标签').check()
  await service(panel).selectOption({label:'合成标签服务 · 本机'})
  await name(panel).fill(model)
  const confirm=await review(panel)
  const text=await confirm.innerText()
  requireThat(text.includes(model)&&text.includes('本机')&&!text.includes('外部服务')&&!text.includes('短描述')&&!text.includes('OCR'),'Review does not describe a single local task')
  await proof(desktop,'background-confirm')
  await button(confirm,'取消').click()
  await hidden(confirm)
  requireThat(await enable(panel).isChecked()&&images.length===0,'Cancelling lost options or sent a request')
  await button(await review(panel),'确认保存持续规则').click()
  await saved(panel,true)
  await leave(desktop)
  begin('#48 · verify tag-only binding on the other surface and import one new image')
  const size=web.viewportSize()
  await web.setViewportSize({width:720,height:620})
  panel=await settings(web)
  await saved(panel,true)
  await service(panel).scrollIntoViewIfNeeded()
  requireThat(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Rule controls overflow narrow settings')
  await proof(web,'background-tag-only')
  requireThat(images.length===0,'Enabling analysis processed a pre-existing image')
  await add('Lagoon-two','#137b9a',2)
  await panel.getByText(/标签 · 已保存 · 第 1 次尝试/).waitFor({timeout:45000})
  await panel.getByText(/标签 · 已保存 · 第 1 次尝试/).scrollIntoViewIfNeeded()
  requireThat(images.length===1&&inspectService(),'Unexpected request count or image')
  await proof(web,'background-saved')
  begin('#48 · pause from the browser before the next import')
  await enable(panel).uncheck()
  const pause=await review(panel)
  requireThat((await pause.innerText()).includes('暂停'),'Missing pause disclosure')
  await proof(web,'background-pause')
  await button(pause,'确认保存持续规则').click()
  await saved(panel,false)
  await leave(web)
  await web.setViewportSize(size)
  await add('Lagoon-three','#367c9a',3)
  await link(desktop,'资料库管理').click()
  await button(desktop,'关闭素材库').click()
  for(const page of [desktop,web])await visible(button(page,'重新打开上次素材库'))
  const latest=await restartWorkspace()
  desktop=latest.desktop;web=latest.web
  begin('#48 · verify actual suggestions, no historical or paused work and no resubmission after full restart')
  await button(desktop,'打开已有素材库').click()
  await button(desktop,'打开文件夹 library').click()
  await button(desktop,'选择此文件夹').click()
  for(const page of [desktop,web]){
    await button(page,'重新查询').click()
    await count(page,3)
    for(const title of ['Lagoon','Lagoon-two','Lagoon-three']){
      await button(page,'查看 '+title).click()
      const detail=region(page,'素材详细分析')
      await visible(detail)
      const tag=button(detail,'确认 AI 标签 几何')
      if(title==='Lagoon-two')await visible(tag)
      else await hidden(tag)
      await button(page,'关闭素材详情').click()
    }
    panel=await settings(page)
    await saved(panel,false)
    const ledger=panel.locator('[aria-label="后台执行与中断记录"] article')
    requireThat(await ledger.count()===1&&(await ledger.innerText()).includes('Lagoon-two'),'Unexpected saved ledger after restart')
    await ledger.scrollIntoViewIfNeeded()
    await proof(page,'background-reopened')
    await leave(page)
  }
  requireThat(images.length===1&&inspectService(),'Unexpected work after pause or app restart')
  const originals=(await fs.readdir(join(library,'Originals'),{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
  const managed=await Promise.all(originals.map(f=>digest(join(f.parentPath,f.name))))
  for(const [file,hash] of files)requireThat(managed.includes(hash)&&await digest(file)===hash,'Additional source changed')
  record('explicit tag-only rule, one new asset, pause and restart',{images,additional:files.map(([,hash])=>hash)})
  return managed
}
