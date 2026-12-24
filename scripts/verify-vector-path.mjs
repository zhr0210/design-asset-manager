import fs from 'node:fs/promises'
import {join} from 'node:path'
import sharp from 'sharp'
import {editorCommand,editTracedPath} from './test-support/vector-editor.mjs'
import {sampleShape,alternateArt,compareTracing} from './test-support/vector-fixtures.mjs'

export async function verifyVectorPath({desktop,web,home,library,restartWorkspace,begin,proof,record,
  visible,hidden,button,region,link,textbox,role,exact,digest,requireThat}) {
  let pages=[desktop,web]
  const editor=process.env.DAM_VERIFY_INKSCAPE
  const editorHome=join(home,'editor')
  if (editor) {
    requireThat(editor.startsWith('/') && editor.endsWith('/Inkscape.app/Contents/MacOS/inkscape'),'Expected a local Inkscape application')
    const version=editorCommand(editor,editorHome,['--version']).stdout.match(/^Inkscape [\d.]+/)?.[0]
    requireThat(version,'Unable to identify design software')
    record('editor identity',{version})
  }
  const count=async(page,n)=>visible(exact(region(page,'检索状态'),'已显示 '+n+'/'+n))
  const source=join(home,'studio','Loops.png')
  const desktopDir=join(home,'chosen')
  const name='Loops-描摹.svg'
  const picture=sampleShape(alternateArt.rings)
  begin('T33 · copy a generated transparent mark to an empty library')
  for(const dir of [join(home,'studio'),library,desktopDir]) await fs.mkdir(dir)
  await sharp(picture.data,{raw:{width:picture.width,height:picture.height,channels:4}}).png().toFile(source)
  const original=await digest(source)
  const checkOriginals=async(root,expected)=>{
    const rows=await fs.readdir(join(root,'Originals'),{recursive:true,withFileTypes:true})
    const hashes=await Promise.all(rows.filter(row=>row.isFile()).map(row=>digest(join(row.parentPath,row.name))))
    requireThat(hashes.sort().join()===expected.slice().sort().join() && await digest(source)===original,'Unexpected original or delivery mutation')
    record('verified source and managed bytes',{hashes})
  }
  await button(desktop,'创建素材库').click()
  await button(desktop,'打开文件夹 library').click()
  await button(desktop,'选择此文件夹').click()
  await button(desktop,'确认创建并打开').click()
  for (const page of pages) await visible(region(page,'素材库为空'))
  await button(desktop,'添加素材').first().click()
  await button(desktop,'打开文件夹 studio').click()
  await button(desktop,'Loops.png').click()
  await button(desktop,'选择文件').click()
  await button(desktop,'确认复制并收录').click()
  await visible(exact(desktop,'已收录 1 个素材，来源文件已保留。'))
  await button(desktop,'关闭资料库管理').click()
  await count(desktop,1)
  await button(web,'重新查询').click()
  await count(web,1)
  await checkOriginals(library,[original])

  const checkVector=async(file,label)=>{
    const text=await fs.readFile(file,'utf8')
    requireThat(text.length<2*1024**2 && /<path id="shape-1"/.test(text) &&
      !/<(?!svg |path |\/svg>)|href=|https?:\/\/(?!www.w3.org\/2000\/svg")|url\(|data:|style=| on\w+\s*=/i.test(text),'Unsafe or non-editable vector delivery')
    const output=await sharp(Buffer.from(text),{limitInputPixels:256*256}).ensureAlpha().raw().toBuffer()
    const quality=compareTracing(picture,output)
    requireThat(quality.holes===quality.tracedHoles && quality.contourPercent<=3 && quality.color<=5 && quality.alpha<=5,'Shape integrity changed')
    const hash=await digest(file)
    record('verified editable geometry '+label,{hash,quality})
    if (editor) {
      const edit=await editTracedPath(editor,editorHome,file,join(home,'edited-'+label+'.svg'))
      requireThat(!edit.needsConversion && edit.original===hash,'Expected an editable native path')
      record('edited and reopened in design software '+label,edit)
    }
    return hash
  }
  const open=async page=>{
    await page.bringToFront()
    await button(page,'查看 Loops').click()
    await button(region(page,'素材详细分析'),'SVG 描摹').click()
    const dialog=role(page,'dialog','SVG 描摹')
    await visible(dialog)
    return dialog
  }
  const preview=async dialog=>{
    await button(dialog,'生成描摹预览').click()
    await visible(role(dialog,'img','描摹结果'))
    await visible(button(dialog,'导出 SVG 文件'))
    requireThat(await dialog.getByRole('img').count()===2,'Review requires two decoded rasters')
  }
  let delivered
  for(const page of pages) {
    const label=page===web?'web':'desktop'
    begin('T33 · compare two local rasters on '+label)
    const dialog=await open(page)
    const input=role(dialog,'combobox','描摹来源')
    requireThat(await input.inputValue()==='original','Unexpected input source')
    if (page===web) {
      await input.selectOption('preview')
      await role(dialog,'combobox','简化程度').selectOption('smooth')
      await preview(dialog)
      await proof(page,'vector-preview-source')
      await input.selectOption('original')
      await hidden(button(dialog,'导出 SVG 文件'))
      await role(dialog,'combobox','简化程度').selectOption('balanced')
    }
    await preview(dialog)
    const views=dialog.getByRole('group',{name:/对照区/})
    requireThat(await views.evaluateAll(items=>items.length===2 && items.every(el=>
      el.scrollWidth===el.clientWidth && el.scrollHeight===el.clientHeight)), 'Fitted image is clipped')
    await proof(page,'vector-compare')
    await button(dialog,'放大对照').click()
    await role(dialog,'combobox','对照底色').selectOption('dark')
    await views.first().evaluate(el=>el.scrollTo(64,75))
    await page.waitForFunction(()=>document.querySelectorAll('.vector-viewport')[1]?.scrollTop===75)
    requireThat(await views.last().evaluate(el=>el.scrollLeft===64),'Zoom did not follow the source')
    await proof(page,'vector-zoom')
    await button(dialog,'还原对照').click()
    const output=button(dialog,'导出 SVG 文件')
    begin('T33 · independent SVG export on '+label)
    let file
    if (page===desktop) {
      await output.click()
      await button(page,'打开文件夹 chosen').click()
      await button(page,'取消').click()
      await visible(dialog.getByText(/已取消导出/))
      requireThat(!(await fs.readdir(desktopDir)).length,'Cancelled export wrote a file')
      const exportHere=async()=>{
        await output.click()
        await button(page,'打开文件夹 chosen').click()
        await button(page,'选择此文件夹').click()
      }
      await exportHere()
      await visible(exact(dialog,'已导出 '+name))
      file=join(desktopDir,name)
      const prior=await digest(file)
      await exportHere()
      await visible(dialog.getByRole('alert').filter({hasText:/同名/}))
      requireThat(await digest(file)===prior && (await fs.readdir(desktopDir)).length===1,'Collision changed existing file')
      await proof(page,'vector-name-conflict')
    } else {
      const event=page.waitForEvent('download')
      await output.click()
      const download=await event
      requireThat(download.suggestedFilename()===name,'Unexpected SVG download name')
      file=join(home,'browser.svg')
      await download.saveAs(file)
      await visible(dialog.getByText(/已请求下载/))
      await proof(page,'vector-download')
    }
    const hash=await checkVector(file,label)
    if (delivered) requireThat(delivered===hash,'Independent exports do not match')
    delivered=hash
    await button(dialog,'关闭描摹').click()
    await hidden(dialog)
    await button(page,'关闭素材详情').click()
    await count(page,1)
  }
  await checkOriginals(library,[original])

  begin('T34 · review and cancel, then opt in to store the same drawing')
  const review=await open(web)
  await preview(review)
  const confirm=button(review,'确认另存入库')
  const consent=role(review,'checkbox','同意升级素材库至 v19')
  const add=button(review,'另存 SVG 入库')
  await add.click()
  await visible(consent)
  requireThat(!await consent.isChecked() && await confirm.isDisabled(),'Upgrade consent must be explicit')
  await consent.check()
  await button(review,'取消入库').click()
  await checkOriginals(library,[original])
  await add.click()
  requireThat(!await consent.isChecked() && await confirm.isDisabled(),'Cancelled consent must not be reused')
  requireThat(await confirm.evaluate(button=>{
    const dialog=button.closest('dialog')
    const outer=dialog.getBoundingClientRect()
    return button.getBoundingClientRect().bottom<=outer.bottom && dialog.querySelector('.vector-confirm').getBoundingClientRect().top>=outer.top
  }),'Intake action clipped')
  await proof(web,'vector-upgrade')
  await consent.check()
  await confirm.click()
  await visible(review.getByText(/已另存入库/))
  await hidden(add)
  await proof(web,'vector-added')
  await button(review,'关闭描摹').click()
  await button(web,'关闭素材详情').click()
  await checkOriginals(library,[original,delivered])
  const title='Loops-描摹'
  let savedId,sourceId
  const inspect=async(page,label)=>{
    await page.bringToFront()
    const query=textbox(page,'搜索素材')
    await query.fill('')
    await button(page,'重新查询').click()
    await count(page,2)
    const assetTile=target=>page.getByRole('article').filter({has:button(page,'查看 '+target)})
    const src=await assetTile('Loops').getAttribute('data-asset-id')
    const id=await assetTile(title).getAttribute('data-asset-id')
    requireThat(id && src && id!==src && (!savedId || (id===savedId && src===sourceId)),'Asset identity changed')
    savedId=id
    sourceId=src
    await query.fill(title)
    await query.press('Enter')
    await count(page,1)
    await visible(assetTile(title))
    await assetTile(title).locator('img').first().evaluate(img=>img.decode())
    await button(page,'查看 '+title).click()
    const info=region(page,'SVG 描摹来源')
    await visible(exact(info,'Loops'))
    await visible(info.getByText(/受管原件.*8 色.*均衡.*未去噪/))
    await exact(info,'核对来源版本与摘要').click()
    const text=await info.innerText()
    requireThat([src,original,delivered].every(value=>text.includes(value)),'Provenance mismatch')
    await button(info,'导出库内 SVG').scrollIntoViewIfNeeded()
    await proof(page,label)
    return info
  }
  begin('T34 · find the independent vector and inspect its origin on both clients')
  for (const page of pages) {
    await inspect(page,'vector-in-library')
    if(page===desktop) await button(page,'关闭素材详情').click()
  }
  begin('T34 · trash and restore just the SVG')
  await button(web,'移到回收站').click()
  await button(web,'确认移到回收站').click()
  await hidden(button(web,'确认移到回收站'))
  await button(web,'回收站').click()
  await visible(button(web,'恢复素材'))
  await web.getByRole('article').locator('img').first().evaluate(img=>img.decode())
  await proof(web,'vector-trash')
  await button(web,'恢复素材').click()
  await hidden(button(web,'恢复素材'))
  await button(web,'全部').click()
  await inspect(web,'vector-back')
  await button(web,'关闭素材详情').click()
  const closeLibrary=async()=>{
    await desktop.bringToFront()
    await link(desktop,'资料库管理').click()
    await button(desktop,'关闭素材库').click()
    for (const page of pages) await visible(button(page,'重新打开上次素材库'))
  }
  begin('T34 · close the library and quit both clients before reopening')
  await closeLibrary()
  const next=await restartWorkspace()
  desktop=next.desktop
  web=next.web
  pages=[desktop,web]
  begin('T34 · reselect the original library from a new process')
  for(const page of pages) await visible(button(page,'打开已有素材库'))
  await button(desktop,'打开已有素材库').click()
  await button(desktop,'打开文件夹 library').click()
  await button(desktop,'选择此文件夹').click()
  for (const page of pages) {
    await count(page,2)
    await inspect(page,'vector-reopened')
    await button(page,'关闭素材详情').click()
  }
  await closeLibrary()
  begin('T34 · restore a closed library to a different directory')
  for(const dir of ['backup','restored','again']) await fs.mkdir(join(home,dir))
  const select=async(...folders)=>{
    for (const folder of folders) await button(desktop,'打开文件夹 '+folder).click()
    await button(desktop,'选择此文件夹').click()
  }
  await exact(desktop,'完整备份与恢复').click()
  await button(desktop,'备份上次素材库').click()
  await select('backup')
  const status=role(desktop,'status','副本核对结果')
  await visible(exact(status,'备份已核对'))
  const archive=await status.getByText(/^DAM-Backup-/).innerText()
  const seal=await status.getByText(/^清单 SHA-256/).innerText()
  await button(desktop,'从完整备份恢复').click()
  await select('backup',archive)
  await select('restored')
  await visible(exact(status,'恢复副本已核对，待打开'))
  const restored=await status.getByText(/^DAM-Restored-/).innerText()
  requireThat(await status.getByText(/^清单 SHA-256/).innerText()===seal,'Backup receipt changed')
  await proof(desktop,'vector-restored')
  const copy=join(home,'restored',restored)
  const prior=await digest(join(library,'.dam','library.sqlite'))
  await checkOriginals(copy,[original,delivered])
  await button(desktop,'打开已有素材库').click()
  await select('restored',restored)
  for (const page of pages) {
    const label=page===desktop?'desktop':'web'
    begin('T34 · retrieve and re-edit the restored vector on '+label)
    await count(page,2)
    const info=await inspect(page,'vector-restored-origin')
    const output=button(info,'导出库内 SVG')
    let file
    if (page===desktop) {
      await output.click()
      await select('again')
      await visible(exact(info,'已导出 '+name))
      file=join(home,'again',name)
    } else {
      const event=page.waitForEvent('download')
      await output.click()
      const download=await event
      requireThat(download.suggestedFilename()===name,'Restored SVG name changed')
      file=join(home,'again.svg')
      await download.saveAs(file)
      await visible(info.getByText(/已请求下载/))
    }
    await proof(page,'vector-reexport')
    requireThat(await checkVector(file,'restored-'+label)===delivered,'Restored SVG content changed')
    await button(page,'关闭素材详情').click()
  }
  await checkOriginals(copy,[original,delivered])
  await checkOriginals(library,[original,delivered])
  requireThat(await digest(join(library,'.dam','library.sqlite'))===prior,'Reopened the wrong library')
}
