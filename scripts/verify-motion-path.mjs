import {checkTextContrast} from './test-support/text-contrast.mjs'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

export async function verifyMotion({
  desktop, web, home, library, begin, proof, record, visible, hidden, button, region,
  link, textbox, role, exact, digest, requireThat, run, env,
}) {
  const pages = [desktop,web]
  const clip = join(home,'studio','Pulse.mp4')
  const note = '青色场记 · 第 24 帧'
  const focus = page => role(page,'dialog','专注模式')
  const references = page => role(page,'dialog','视频参考 Pulse')
  const card = page => button(page,'查看 Pulse')
  const position = panel => role(panel,'spinbutton','视频跳转时间（秒）')
  const ensureDecoded = async (page,panel) => {
    const player=panel.locator('video[controls]')
    await visible(player)
    await page.waitForFunction(()=>{
      const video = document.querySelector('dialog[open] video[controls]')
      return video?.error || video?.duration > 2 && video?.videoWidth > 0
    })
    const decoded = await player.evaluate(v=>[v.videoWidth,v.videoHeight,v.duration])
    requireThat(decoded[0]===480 && decoded[1]===270 && decoded[2]===3,'Video metadata did not match')
  }
  const verifyOriginals = async source => {
    const entries = await fs.readdir(join(library,'Originals'),{recursive:true,withFileTypes:true})
    const originals = entries.filter(e=>e.isFile())
    requireThat(originals.length===1 && await digest(clip)===source &&
      await digest(join(originals[0].parentPath,originals[0].name))===source,'Clip bytes changed')
    record('verified movie source and managed bytes',{source})
  }
  const openFocus = async page => {
    await page.bringToFront()
    await card(page).press('Space')
    await visible(focus(page))
    await ensureDecoded(page,focus(page))
  }
  const inspectFrames = async page => {
    await openFocus(page)
    await button(focus(page),'查看参考帧 · Motion').click()
    const panel = references(page)
    await visible(panel)
    await ensureDecoded(page,panel)
    const contrast=await checkTextContrast(textbox(panel,'视频公开来源网址'),'::placeholder')
    record('T24 · source URL placeholder contrast',{web:page===web,...contrast})
    return panel
  }
  const leave = async page => {
    await button(references(page),'返回工作集').click()
    await hidden(references(page))
    await button(page,'返回工作模式').click()
    await card(page).waitFor()
  }
  const verifyNote = async panel => {
    const memo = textbox(panel,'参考帧 1 备注')
    await visible(memo)
    requireThat(await memo.inputValue()===note,'Saved frame note mismatch')
    requireThat(await button(panel,'选择参考帧 1').getAttribute('aria-pressed')==='true','Selection was lost')
    requireThat(await role(panel,'combobox','交付内容').inputValue()==='reference-frame','Video silently replaced selected frame')
    const frame=button(panel,'选择参考帧 1')
    const shape=await frame.evaluate(node=>{
      const {borderTopLeftRadius,paddingLeft}=getComputedStyle(node)
      return {radius:parseFloat(borderTopLeftRadius),padding:parseFloat(paddingLeft)}
    })
    requireThat(shape.radius<=shape.padding,'Frame outline obscures picture')
    if(panel.page()===web)requireThat(await button(panel,'用默认应用打开副本').count()===0,'Unexpected native browser action')
    await visible(panel.getByText(/实际 1\.000.*请求 1\.000/))
  }

  begin('T24 · synthesize a silent H.264 clip and create an empty library')
  await fs.mkdir(join(home,'studio'))
  await fs.mkdir(library)
  const frame = color=>'color=c='+color+':s=480x270:d=1:r=24'
  await run('ffmpeg',[
    '-nostdin','-loglevel','error','-f','lavfi','-i',frame('0xd14136'),
    '-f','lavfi','-i',frame('0x27b5c0'),'-f','lavfi','-i',frame('0xf7c044'),
    '-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]',
    '-c:v','libx264','-preset','fast','-g','24','-bf','0','-pix_fmt','yuv420p',
    '-movflags','+faststart','-f','mp4',clip,
  ],{env,timeout:20000})
  const source = await digest(clip)
  await button(desktop,'创建素材库').click()
  await button(desktop,'打开文件夹 library').click()
  await button(desktop,'选择此文件夹').click()
  await button(desktop,'确认创建并打开').click()
  for (const page of pages) await visible(region(page,'素材库为空'))
  begin('T24 · review and confirm movie intake on desktop')
  await button(desktop,'添加素材').first().click()
  await button(desktop,'打开文件夹 studio').click()
  await button(desktop,'Pulse.mp4').click()
  await button(desktop,'选择文件').click()
  await visible(exact(desktop,'MP4'))
  await proof(desktop,'review-movie')
  await button(desktop,'确认复制并收录').click()
  await visible(exact(desktop,'已收录 1 个素材，来源文件已保留。'))
  await button(desktop,'关闭资料库管理').click()
  await verifyOriginals(source)
  await visible(web.getByText(/内容已更新/))
  await button(web,'重新查询').click()
  for(const page of pages)await visible(card(page))
  begin('T24 · play the original and save a work-set reference')
  await openFocus(desktop)
  const video = focus(desktop).locator('video')
  await video.press('Space')
  await desktop.waitForFunction(()=>document.querySelector('video')?.currentTime>0.1)
  await video.press('Space')
  requireThat(await video.evaluate(v=>v.paused&&!v.ended),'Playback did not pause')
  await proof(desktop,'focus-playback')
  await button(focus(desktop),'加入工作集选帧').click()
  await textbox(desktop,'工作集名称').fill('Motion')
  const upgrade = desktop.getByRole('checkbox',{name:/升级到 v16/})
  if(await upgrade.isVisible()){
    requireThat(!await upgrade.isChecked(),'Implicit work-set upgrade')
    await upgrade.check()
  }
  await button(desktop,'保存工作集').click()
  await hidden(textbox(desktop,'工作集名称'))
  begin('T24 · seek, capture and annotate the second scene')
  const editor = await inspectFrames(desktop)
  await position(editor).click()
  requireThat(await position(editor).evaluate(el=>document.activeElement===el),'Editor hidden by another dialog')
  await position(editor).fill('1')
  await desktop.waitForFunction(()=>{
    const video=document.querySelector('dialog[open] video')
    return video && !video.seeking && video.readyState>=2
  })
  const observed = await editor.locator('video').evaluate(v=>({
    seconds:v.currentTime, duration:v.duration, available:Array.from({length:v.seekable.length},(_,i)=>[v.seekable.start(i),v.seekable.end(i)])
  }))
  record('movie seek result',{observed,input:await position(editor).inputValue()})
  requireThat(Math.abs(observed.seconds-1)<0.0001,'Unexpected seek time')
  await button(editor,'保存当前位置为参考帧').click()
  await button(editor,'选择参考帧 1').click()
  await textbox(editor,'参考帧 1 备注').fill(note)
  await button(editor,'保存视频参考设置').click()
  await visible(editor.getByText(/当前设置与已保存内容一致/))
  await verifyNote(editor)
  await proof(desktop,'captured-frame')
  await leave(desktop)
  begin('T24 · read the selected frame in the browser and inspect the actual PNG')
  const readback = await inspectFrames(web)
  await verifyNote(readback)
  await button(readback,'准备交付副本').click()
  const ready = web.waitForEvent('download')
  await link(readback,'下载交付副本').click()
  const download = await ready
  const output = await download.path()
  const picture = sharp(output)
  const {width,height,format} = await picture.metadata()
  const [r,g,b] = await picture.resize(1,1).removeAlpha().raw().toBuffer()
  requireThat(width===480&&height===270&&format==='png'&&r<75&&g>145&&b>160,'Wrong scene or original delivered')
  record('frame handoff decoded',{width,height,format,rgb:[r,g,b],sha256:await digest(output)})
  await proof(web,'delivered-frame')
  begin('T28 · inspect an edited frame with the original video still selected')
  await role(readback,'combobox','交付内容').selectOption('processed-image')
  const review=button(readback,'预览处理结果')
  const prepared=button(readback,'准备交付副本')
  requireThat(await prepared.isDisabled(),'Unreviewed frame enabled delivery')
  await review.click()
  await visible(role(readback,'img','处理前原图'))
  await button(readback,'添加标记').click()
  await button(readback,'向右旋转 90°').click()
  await role(readback,'checkbox','水平镜像').check()
  await role(readback,'checkbox','裁剪画面').check()
  await role(readback,'spinbutton','裁剪宽度百分比').fill('80')
  requireThat(await prepared.isDisabled() && await role(readback,'checkbox','删除图像元数据').isDisabled(),'Changed edits were not protected')
  await review.click()
  const edited=role(readback,'img','处理结果预览')
  await visible(edited)
  await edited.scrollIntoViewIfNeeded()
  const originalRect=await role(readback,'img','处理前原图').boundingBox(),outputRect=await edited.boundingBox()
  if(web.viewportSize()?.width>=1024)requireThat(originalRect&&outputRect&&originalRect.x+originalRect.width<=outputRect.x&&
    Math.abs(originalRect.y-outputRect.y)<8,'Wide frame review did not present the two images side by side')
  await proof(web,'processed-frame-review')
  await prepared.click()
  const editedDownload=web.waitForEvent('download')
  await link(readback,'下载交付副本').click()
  const processed=await (await editedDownload).path()
  const actual=await sharp(processed).metadata()
  requireThat(actual.width===216 && actual.height===480 && actual.format==='png' && !actual.exif &&
    !actual.iptc && !actual.icc && !actual.xmp && (actual.pages??1)===1,'Incorrect frame crop, direction or metadata')
  const data=await sharp(processed).removeAlpha().raw().toBuffer()
  for(let y=48;y<192;y++)for(let x=27;x<81;x++){
    const offset=(y*216+x)*3
    requireThat(data[offset]===16 && data[offset+1]===16 && data[offset+2]===16,'A masked source pixel survived in the transformed frame')
  }
  const surrounding=await sharp(processed).extract({left:91,top:0,width:125,height:480}).resize(1,1).removeAlpha().raw().toBuffer()
  requireThat(surrounding[0]<75&&surrounding[1]>145&&surrounding[2]>160,'Incorrect unmarked frame content')
  record('masked frame received',{width:actual.width,height:actual.height,sha256:await digest(processed),maskedPixels:54*144})
  await readback.getByText('核对来源与处理范围',{exact:true}).click()
  await visible(exact(readback,await digest(processed)))
  await visible(exact(readback,await digest(output)))
  await proof(web,'processed-frame-downloaded')
  await verifyOriginals(source)
  await leave(web)
  begin('T24 · close and reopen with both clients connected')
  await link(desktop,'资料库管理').click()
  await button(desktop,'关闭素材库').click()
  for(const page of pages)await visible(button(page,'重新打开上次素材库'))
  await button(desktop,'重新打开上次素材库').click()
  for(const page of pages){
    const panel = await inspectFrames(page)
    await verifyNote(panel)
    await proof(page,'frame-reopened')
    await leave(page)
  }
  await verifyOriginals(source)
}
