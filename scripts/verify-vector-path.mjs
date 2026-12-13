import fs from 'node:fs/promises'
import {join} from 'node:path'
import sharp from 'sharp'
import {editorCommand,editTracedPath} from './test-support/vector-editor.mjs'
import {sampleShape,alternateArt,compareTracing} from './test-support/vector-fixtures.mjs'

export async function verifyVectorPath({desktop,web,home,library,begin,proof,record,
  visible,hidden,button,region,role,exact,digest,requireThat}) {
  const pages=[desktop,web]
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
}
