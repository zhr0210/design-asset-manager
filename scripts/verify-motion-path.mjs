import fs from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export async function verifyMotion({
  desktop, web, home, library, begin, proof, record, visible, hidden, button, region,
  link, textbox, role, exact, digest, requireThat, run, env,
}) {
  const pages = [desktop,web]
  const clip = join(home,'studio','Pulse.mp4')
  const inspector=page=>region(page,'素材详细分析')
  const card = page => button(page,'查看 Pulse')
  const ensureDecoded = async (page,panel) => {
    const player=panel.locator('video[controls]')
    await visible(player)
    await page.waitForFunction(()=>{
      const video = document.querySelector('video[controls]')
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
  const openInspector = async page => {
    await page.bringToFront()
    await card(page).press('Space')
    await visible(inspector(page))
    await ensureDecoded(page,inspector(page))
  }
  begin('T24 · synthesize a silent H.264 clip and create an empty library')
  await fs.mkdir(join(home,'studio'))
  await fs.mkdir(library)
  const frame = color=>'color=c='+color+':s=480x270:d=1:r=24'
  const swiftClip = () => run('swift',[fileURLToPath(new URL('./test-support/write-test-clip.swift',import.meta.url)),clip],{timeout:90000})
  await run('ffmpeg',[
    '-nostdin','-loglevel','error','-f','lavfi','-i',frame('0xd14136'),
    '-f','lavfi','-i',frame('0x27b5c0'),'-f','lavfi','-i',frame('0xf7c044'),
    '-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]',
    '-c:v','libx264','-preset','fast','-g','24','-bf','0','-pix_fmt','yuv420p',
    '-movflags','+faststart','-f','mp4',clip,
  ],{env,timeout:20000}).catch(error => { if (error.code !== 'ENOENT') throw error; return swiftClip() })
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
  // The first video decode of a session starts the system video service, which can take half a minute in a virtual machine.
  await exact(desktop,'已收录 1 个素材，来源文件已保留。').waitFor({timeout:90000})
  await button(desktop,'关闭资料库管理').click()
  await verifyOriginals(source)
  await visible(web.getByText(/内容已更新/))
  await button(web,'重新查询').click()
  for(const page of pages)await visible(card(page))
  const playback=async (page,label)=>{
    await openInspector(page)
    requireThat(await page.getByRole('button',{name:/工作集|专注/}).count()===0,'Retired video action')
    const video=inspector(page).locator('video')
    await video.press('Space')
    await page.waitForFunction(()=>document.querySelector('video')?.currentTime>0.1)
    await video.press('Space')
    requireThat(await video.evaluate(v=>v.paused&&!v.ended),'Playback did not pause')
    await proof(page,label)
    await button(page,'关闭素材详情').click()
    await hidden(video)
  }
  for (const page of pages) await playback(page,'inspector-playback')
  await verifyOriginals(source)
  begin('T24 · close and reopen with both clients connected')
  await link(desktop,'资料库管理').click()
  await button(desktop,'关闭素材库').click()
  for(const page of pages)await visible(button(page,'重新打开上次素材库'))
  await button(desktop,'重新打开上次素材库').click()
  for (const page of pages) await playback(page,'inspector-reopened')
  await verifyOriginals(source)
}
