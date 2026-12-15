import fs from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

async function openInEditor(home,input,label,expected,record) {
  const binary=process.env.DAM_VERIFY_INKSCAPE
  if(!binary)return
  if(!binary.startsWith('/')||!binary.endsWith('/Inkscape.app/Contents/MacOS/inkscape'))
    throw Error('Expected an absolute Inkscape application executable')
  const work=await fs.mkdtemp(join(home,'editor-'))
  const env={HOME:work,USERPROFILE:work,CFFIXED_USER_HOME:work,PATH:'/usr/bin:/bin',TMPDIR:work,
    XDG_CONFIG_HOME:join(work,'.config'),XDG_CACHE_HOME:join(work,'.cache'),INKSCAPE_PROFILE_DIR:join(work,'profile'),LANG:'en_US.UTF-8'}
  const run=(...args)=>promisify(execFile)(binary,args,{env,cwd:work,timeout:60000,maxBuffer:65536})
  const version=(await run('--version')).stdout.match(/^Inkscape [\d.]+/)?.[0]
  if(!version)throw Error('Unrecognized editor')
  const pdf=label==='pdf'
  const file=join(work,'received.'+(pdf?'pdf':'png'))
  const hash=async path=>createHash('sha256').update(await fs.readFile(path)).digest('hex')
  const received=await hash(input)
  await fs.copyFile(input,file)
  const pages=[]
  for (const [i,reference] of expected.entries()) {
    const output=join(work,'opened-'+i+'.png')
    const {data,info}=await sharp(reference).ensureAlpha().raw().toBuffer({resolveWithObject:true})
    const {stderr}=await run(file,...(pdf?['--pages='+(i+1)]:[]),'--export-area-page','--export-filename='+output,
      '--export-width='+info.width,'--export-height='+info.height)
    const opened=await sharp(output).ensureAlpha().raw().toBuffer()
    if(!opened.equals(data))throw Error('Editor pixels diverged from delivery')
    pages.push({page:i+1,width:info.width,height:info.height,rgba:createHash('sha256').update(opened).digest('hex'),
      diagnostic:!stderr.trim()?'none':stderr.includes("Couldn't parse text in PDF from UTF16")?'pdf-text-warning':'editor-warning'})
  }
  if((await hash(file))!==received)throw Error('Editor unexpectedly changed the input')
  record('T27 · external editor reopened '+label,{version,received,pages})
}

async function readArchive(file) {
  const bytes=await fs.readFile(file)
  return new Promise((resolve,reject)=>{
    yauzl.fromBuffer(bytes,{lazyEntries:true},(error,zip)=>{
      if(error)return reject(error)
      const items=[]
      zip.on('error',reject)
      zip.on('end',()=>resolve(items))
      zip.on('entry',entry=>zip.openReadStream(entry,(error,stream)=>{
        if(error)return reject(error)
        const digest=createHash('sha256')
        stream.on('data',block=>digest.update(block))
        stream.on('error',reject)
        stream.on('end',()=>{
          items.push({name:entry.fileName,sha256:digest.digest('hex')})
          zip.readEntry()
        })
      }))
      zip.readEntry()
    })
  })
}

// System PDF reader checks page order and pixels independently of the encoder.
async function checkPages(file,images,home) {
  const script=`import CoreGraphics
import Foundation
import ImageIO
let files=Array(CommandLine.arguments.dropFirst()).map{URL(fileURLWithPath:$0)}
guard files.count==4,let book=CGPDFDocument(files[0] as CFURL),book.numberOfPages==3 else{exit(1)}
let width=768,height=1080
func render(_ paint:(CGContext)->Void)->Data {
    let context=CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:width*4,
        space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.interpolationQuality = .none
    context.setFillColor(gray:1,alpha:1)
    context.fill(CGRect(x:0,y:0,width:width,height:height))
    paint(context)
    return Data(bytes:context.data!,count:width*height*4)
}
for index in 1...3 {
    guard let page=book.page(at:index),let source=CGImageSourceCreateWithURL(files[index] as CFURL,nil),
          let original=CGImageSourceCreateImageAtIndex(source,0,nil) else{exit(2)}
    let bounds=page.getBoxRect(.mediaBox)
    guard bounds==CGRect(x:0,y:0,width:width,height:height) else{exit(3)}
    let pageBytes=render{$0.drawPDFPage(page)}
    let imageBytes=render{$0.draw(original,in:bounds)}
    if pageBytes != imageBytes {exit(3+Int32(index))}
}
print("verified")`
  const env={HOME:home,TMPDIR:home,CLANG_MODULE_CACHE_PATH:join(home,'pdf-modules'),PATH:'/usr/bin:/bin'}
  const {stdout}=await promisify(execFile)('/usr/bin/swift',['-e',script,file,...images],{env,timeout:120000})
  if(stdout.trim()!=='verified')throw Error('PDF page check incomplete')
}


const subjects = [
  ['Tidal', 'JUNE', '潮汐 六月版'],
  ['Tidal', 'JULY', '潮汐 七月版'],
  ['Tidal', 'JULY', '外场版'],
  ['Proof', 'JULY'],
  ['Blank', '']
]
const setName = 'Studio 03'
const ordered = ['Proof', 'Tidal', 'Blank']
const filterName = '海报系列'
const tidalCaptions = subjects.filter(([title, , caption]) => title === 'Tidal' && caption).map(([, , caption]) => caption)

async function poster(index, file) {
  const month = subjects[index][1]
  const marks = month ? `<g font-family="Helvetica, sans-serif" fill="#143043">
    <text x="54" y="160" font-size="124" font-weight="bold" letter-spacing="-5">TIDAL</text>
    <text x="57" y="217" font-size="22" letter-spacing="7">OPEN AIR • SERIES 01</text>
    <text x="57" y="1022" font-size="25" letter-spacing="2">${month} 2026</text>
    <text x="713" y="1022" text-anchor="end" font-size="25">PIER 09</text></g>` : ''
  const image = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1080">
    <rect width="768" height="1080" fill="#f7f1df"/>
    <circle cx="${[484,484,374,485,298][index]}" cy="435" r="150" fill="#ff654e"/>
    <path fill="#348c99" d="M0 552 Q240 356 460 565 T800 520V938H0Z"/>
    <path fill="#143043" d="M0 680 Q240 846 480 667 T800 654V938H0Z"/>${marks}</svg>`
  const poster = sharp(Buffer.from(image))
  if(index===1)poster.withExif({IFD0:{Artist:'PIER 09 Studio',Copyright:'Harbor 2026'}})
  await poster.png().toFile(file)
}

export async function verifyTidal({ desktop, web, home, library, idle, startOnWeb, begin, proof, record,
  visible, hidden, button, region, link, textbox, role, exact, digest, requireThat }) {
  const start = startOnWeb ? web : desktop
  const other = startOnWeb ? desktop : web
  const pages = [start, other]
  const listing = page => region(page, '检索状态')
  const count = (page, n) => visible(exact(listing(page), '已显示 ' + n + '/' + n))
  const requery = async (page, n) => {
    await button(page, '重新查询').click()
    await count(page, n)
  }
  const openSmartFilter = async (page, expectedCaptions, label) => {
    await button(page, '智能筛选').click()
    const smart = role(page, 'dialog', '智能筛选')
    await visible(smart)
    const openFilter = button(smart, '打开筛选 ' + filterName)
    await visible(openFilter)
    requireThat(await smart.getByRole('button', { name: /^打开筛选 / }).count() === 1, 'Unexpected extra smart filter persisted')
    await openFilter.click()
    await hidden(smart)
    await count(page, expectedCaptions.length)
    requireThat(await textbox(page, '搜索素材').inputValue() === 'Tidal', 'Smart filter query did not load')
    requireThat(await button(page, '查看 Tidal').count() === expectedCaptions.length, 'Smart filter card count mismatch')
    await visible(page.getByRole('article').first().getByText(/标题：Tidal|文件名：Tidal\.png/))
    const seen = new Set()
    for (const k of expectedCaptions.keys()) {
      await button(page, '查看 Tidal').nth(k).click()
      const editor = region(page, '素材编辑工具')
      await visible(editor)
      const anyCaption = expectedCaptions.reduce((acc, text) => acc ? acc.or(exact(editor, text)) : exact(editor, text), null)
      await visible(anyCaption.first())
      let matched = ''
      for (const text of expectedCaptions) {
        if (await exact(editor, text).isVisible()) { matched = text; break }
      }
      requireThat(Boolean(matched) && !seen.has(matched), 'Smart filter returned unexpected poster edition')
      seen.add(matched)
      await button(page, '关闭素材详情').click()
      await hidden(editor)
    }
    requireThat(seen.size === expectedCaptions.length, 'Smart filter missed a poster edition')
    record('T22 · smart filter matched all Tidal editions', { stage: label, filterName, captions: [...seen] })
    await proof(page, label)
    await button(page, '清除搜索').click()
    await count(page, subjects.length)
    requireThat((await textbox(page, '搜索素材').inputValue()) === '', 'Smart filter query was not cleared')
  }
  const source = i => join(home, 'set-' + i, subjects[i][0] + '.png')
  const hashes = []
  const verifyOriginals = async path => {
    const entries = await fs.readdir(join(path, 'Originals'), { recursive: true, withFileTypes: true })
    const originals = await Promise.all(entries.filter(e => e.isFile()).map(e => digest(join(e.parentPath, e.name))))
    for (const [i, value] of hashes.entries()) requireThat(await digest(source(i)) === value, 'Source changed')
    requireThat(originals.sort().join() === [...hashes].sort().join(), 'Originals changed')
    record('source and managed bytes verified', { hashes })
  }
  begin('T01 · build generated posters and open an empty library')
  await fs.mkdir(library)
  await fs.mkdir(join(home,'backup-location'))
  await fs.mkdir(join(home,'restore-location'))
  for (const i of subjects.keys()) {
    await fs.mkdir(join(home, 'set-' + i))
    await poster(i, source(i))
    hashes.push(await digest(source(i)))
  }
  requireThat(new Set(hashes).size === subjects.length, 'Fixture collision')
  record('candidate viewports', { desktop: await desktop.evaluate(() => [innerWidth, innerHeight]), web: web.viewportSize() })
  await button(start, '创建素材库').click()
  await button(start, '打开文件夹 library').click()
  await button(start, '选择此文件夹').click()
  await button(start, '确认创建并打开').click()
  for (const page of pages) await visible(region(page, '素材库为空'))
  for (const [i, [title, , caption]] of subjects.entries()) {
    begin('T01 · copy sample ' + i)
    await button(start, '添加素材').first().click()
    await button(start, '打开文件夹 set-' + i).click()
    await button(start, title + '.png').click()
    await button(start, '选择文件').click()
    await button(start, '确认复制并收录').click()
    await visible(exact(start, '已收录 1 个素材，来源文件已保留。'))
    await button(start, '关闭资料库管理').click()
    await count(start, i + 1)
    if (!caption) continue
    begin('T01 · describe new sample ' + i)
    await button(start, '查看 ' + title).first().click()
    const editor = region(start, '素材编辑工具')
    await exact(editor, '暂无画面描述。点击编辑添加。').hover()
    await button(editor, '编辑描述').click()
    await textbox(editor, '素材描述').fill(caption)
    await button(editor, '保存').click()
    await visible(exact(editor, caption))
    if(i===1){
      begin('T27 · distinguish July file credits from manually checked usage')
      const inspector=region(start,'素材详细分析')
      await exact(inspector,'来源与使用条件').click()
      await visible(exact(inspector,'PIER 09 Studio'))
      await visible(exact(inspector,'Harbor 2026'))
      await visible(exact(inspector,'待核对'))
      await button(inspector,'编辑使用说明').click()
      const fields={'记录作者':'海港工作室','记录来源':'合成样稿','记录版本':'七月内场','使用范围':'限内部校对','核对依据':'内部核对单 HD-07'}
      for(const [name,text] of Object.entries(fields))await textbox(inspector,name).fill(text)
      const upgrade=inspector.getByRole('checkbox',{name:/升级到 v18/})
      await visible(upgrade)
      requireThat(!await upgrade.isChecked()&&await button(inspector,'保存使用说明').isDisabled(),'Unconfirmed usage migration')
      await inspector.getByRole('checkbox',{name:/已按依据核对/}).check()
      await upgrade.check()
      await button(inspector,'保存使用说明').click()
      await visible(exact(inspector,'使用说明已保存。'))
      await visible(inspector.getByText(/人工记录与文件信息存在差异/))
      await exact(inspector,'内部核对单 HD-07').scrollIntoViewIfNeeded()
      await proof(start,'usage-saved')
    }
    await button(start, '关闭素材详情').click()
    if (i === 0) {
      begin('T22 · search Tidal with one poster and save a named smart filter')
      const search = textbox(start, '搜索素材')
      await search.fill('Tidal')
      await search.press('Enter')
      await count(start, 1)
      await visible(start.getByRole('article').getByText(/标题：Tidal|文件名：Tidal\.png/))
      requireThat(await button(start, '查看 Tidal').count() === 1, 'Expected one Tidal match before saving smart filter')
      requireThat((await textbox(other, '搜索素材').inputValue()) === '', 'Session search leaked')
      await button(start, '查看 Tidal').click()
      await visible(exact(region(start, '素材编辑工具'), caption))
      await button(start, '关闭素材详情').click()
      await hidden(region(start, '素材编辑工具'))
      await button(start, '智能筛选').click()
      const smart = role(start, 'dialog', '智能筛选')
      await visible(smart)
      await button(smart, '保存当前搜索').click()
      await textbox(smart, '筛选名称').fill(filterName)
      requireThat(await textbox(smart, '保存的查询').inputValue() === 'Tidal', 'Smart filter query mismatch')
      await visible(exact(smart, '全库'))
      await visible(smart.getByText('文字与标签'))
      await visible(smart.getByText('相关程度'))
      await visible(smart.getByText(/已确认|建议/))
      const smartUpgrade = smart.getByRole('checkbox', { name: /升级.*v17|v17.*升级/ })
      const readyToSave = smart.getByRole('button', { name: '保存智能筛选', exact: true, disabled: false })
      await visible(smartUpgrade.or(readyToSave).first())
      if (await smartUpgrade.isVisible()) {
        requireThat(!(await smartUpgrade.isChecked()), 'Smart filter upgrade must be explicitly confirmed')
        await smartUpgrade.check()
        requireThat(await smartUpgrade.isChecked(), 'Smart filter upgrade confirmation was not checked')
      }
      await proof(start, 'smart-filter-save')
      await button(smart, '保存智能筛选').click()
      await visible(button(smart, '打开筛选 ' + filterName))
      requireThat(await smart.getByRole('button', { name: /^打开筛选 / }).count() === 1, 'Unexpected extra smart filter persisted')
      await button(smart, '关闭智能筛选').click()
      await hidden(smart)
      await button(start, '清除搜索').click()
      await count(start, 1)
      await visible(start.getByRole('article').filter({ hasText: '人工描述 · ' + caption }))
      requireThat((await search.inputValue()) === '', 'Smart filter setup query was not cleared')
    }
  }
  await verifyOriginals(library)
  await requery(other, subjects.length)
  await proof(start, 'posters')
  begin('T22 · open the saved smart filter on both clients after importing all posters')
  for (const page of pages) await openSmartFilter(page, tidalCaptions, 'smart-filter-all')
  begin('T19 · scroll the gallery and find the July edition by keyboard on each client')
  for (const page of pages) {
    const surface = page === desktop ? 'desktop' : 'browser'
    await page.bringToFront()
    const first = page.getByRole('article').first()
    await first.hover()
    await page.mouse.wheel(0, -2000)
    const gallery = page.locator('.lc-gallery-scroll')
    await page.waitForFunction(() => document.querySelector('.lc-gallery-scroll')?.scrollTop === 0)
    const range = await gallery.evaluate(el => el.scrollHeight - el.clientHeight)
    const frames = gallery.evaluate(async el => {
      const times = [], offsets = []
      while (times.length < 48) {
        times.push(await new Promise(requestAnimationFrame))
        offsets.push(el.scrollTop)
      }
      const intervals = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b)
      return { samples: intervals.length, p95Ms: +intervals[Math.ceil(intervals.length * .95) - 1].toFixed(2),
        maxMs: +intervals.at(-1).toFixed(2), movedPx: Math.max(...offsets) - Math.min(...offsets),
        positions: new Set(offsets).size }
    })
    const [sample] = await Promise.all([frames, (async () => {
      for (let i = 0; i < 16; i++) {
        await page.mouse.wheel(0, i < 8 ? 50 : -50)
        await page.evaluate(() => new Promise(requestAnimationFrame))
      }
    })()])
    record('T19 · foreground wheel and animation frames', { surface, range, ...sample })
    requireThat(range <= 0 || sample.movedPx > 0, 'No scrolling observed on ' + surface)
    const search = textbox(page, '搜索素材')
    await search.focus()
    const input = performance.now()
    await page.keyboard.insertText('七月版')
    await page.keyboard.press('Enter')
    await count(page, 1)
    const poster = button(page, '查看 Tidal')
    await visible(poster)
    await visible(page.getByRole('article').getByText('人工描述：潮汐 七月版'))
    const elapsed = Math.round(performance.now() - input)
    await poster.focus()
    await page.keyboard.press('Tab')
    const check = role(page, 'checkbox', '选择 Tidal')
    requireThat(await check.evaluate(input => {
      const label = input.closest('label')
      const r = label.getBoundingClientRect()
      return input === document.activeElement && r.width >= 24 && r.height >= 24 &&
        label.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    }), 'Keyboard selection was obscured on ' + surface)
    await page.keyboard.press('Space')
    requireThat(await check.isChecked(), 'Selection failed on ' + surface)
    record('T19 · submitted Chinese text and selected with Space', { surface, explicitInputToResultMs: elapsed })
    await proof(page, 'keyboard-selection')
    await page.keyboard.press('Space')
    requireThat(!await check.isChecked(), 'Deselection failed on ' + surface)
    await button(page, '清除搜索').click()
    await count(page, subjects.length)
  }
  begin('T21 · check measured colors, confirm a color query and share a palette')
  const paletteName='Tidal studio colors', adjusted='#295E74'
  const openPalette=async(page,hex,label)=>{
    await button(page,'文件夹').click()
    await button(page,'打开文件夹 '+paletteName).click()
    await visible(button(page,'复制收藏颜色 '+hex))
    requireThat(await page.getByRole('button',{name:/^复制收藏颜色 /}).count()===1,'Unexpected extra saved color')
    await proof(page,label)
  }
  const band=region(start,'配色与占比')
  await textbox(start,'搜索素材').fill('七月版')
  await count(start,1)
  await button(start,'查看 Tidal').click()
  const firstSwatch=band.getByRole('button',{name:/^复制颜色 #/}).first()
  await visible(firstSwatch)
  const hex=(await firstSwatch.getAttribute('aria-label')).slice(-7)
  requireThat(/^#[0-9a-f]{6}$/i.test(hex)&&hex!==adjusted,'Expected measured preview swatch')
  await visible(exact(band,'预览测量'))
  await firstSwatch.press('Shift+F10')
  await role(start,'menuitem','按此颜色查找').click()
  const settings=role(start,'dialog','检索与索引维护')
  const input=textbox(settings,'查找颜色代码')
  await visible(input)
  requireThat(await input.inputValue()===hex,'Swatch was not prefilled')
  requireThat(await button(settings,'移除颜色筛选').count()===0,'A draft color was applied before confirmation')
  await role(settings,'spinbutton','颜色最低占比').fill('10')
  await role(settings,'combobox','颜色近色范围').selectOption('15')
  await proof(start,'color-filter')
  await button(settings,'应用颜色筛选').click()
  await visible(settings.getByText(/颜色测量 [1-5]\/[1-5]/))
  await count(start,1)
  await visible(start.getByRole('article').getByText('人工描述：潮汐 七月版'))
  await button(settings,'移除颜色筛选').click()
  await button(settings,'收起检索设置').click()
  await count(start,1)
  requireThat(await textbox(start,'搜索素材').inputValue()==='七月版','Removing color cleared text')
  await firstSwatch.click({button:'right'})
  await role(start,'menuitem','添加到色板…').click()
  const saveColor=role(start,'dialog','收藏颜色')
  await textbox(saveColor,'文件夹名称').fill(paletteName)
  requireThat(await textbox(saveColor,'颜色代码').inputValue()===hex,'Saved a different swatch')
  await button(saveColor,'保存颜色').click()
  await hidden(saveColor)
  await button(start,'关闭素材详情').click()
  await button(start,'清除搜索').click()
  await count(start,subjects.length)
  await openPalette(other,hex,'color-read')
  await button(other,'调整收藏颜色 '+hex).click()
  const adjustColor=role(other,'dialog','调整收藏颜色')
  await textbox(adjustColor,'颜色代码').fill(adjusted)
  await button(adjustColor,'保存颜色').click()
  await hidden(adjustColor)
  await visible(button(other,'复制收藏颜色 '+adjusted))
  await openPalette(start,adjusted,'color-adjusted')
  record('T21 · palette read and adjusted on the other client',{hex,adjusted})
  for(const page of pages){
    await button(page,'全部').click()
    await count(page,subjects.length)
  }
  const findJuly = async page => {
    const started = performance.now()
    const search = textbox(page, '搜索素材')
    const unchanged = await search.inputValue() === '七月版'
    if (unchanged) await requery(page, 1)
    else {
      await search.fill('七月版')
      await count(page, 1)
    }
    await visible(page.getByRole('article').getByText('人工描述：潮汐 七月版'))
    await visible(button(page, '查看 Tidal'))
    const elapsed = Math.round(performance.now() - started)
    record('T01 · manual evidence and one match', unchanged ? { requeryMs: elapsed } : { inputToResultMs: elapsed })
    await proof(page, 'july')
  }
  begin('T23 · compare the three editions, then return without losing order')
  for(const caption of ['潮汐 六月版','潮汐 七月版','外场版']){
    const card=start.getByRole('article').filter({hasText:'人工描述 · '+caption})
    await role(card,'checkbox','选择 Tidal').press('Space')
  }
  const compare=button(start,'比较已选素材'),comparison=role(start,'dialog','比较已选素材')
  const pane=(i,name)=>role(comparison,'group','比较位 '+i+' · '+name)
  const inspectPane=async element=>{
    await visible(element)
    const img=role(element,'img','Tidal')
    await visible(img)
    const rendered=await img.evaluate(async node=>{
      await node.decode()
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const r=node.getBoundingClientRect()
      return {width:r.width,height:r.height,pixels:[node.naturalWidth,node.naturalHeight],
        inside:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight}
    })
    record('T23 · displayed bounds after decoding',rendered)
    requireThat(rendered.inside&&Math.abs(rendered.width/rendered.height-768/1080)<.01,'Poster edges or aspect ratio lost')
    return rendered
  }
  await compare.press('Enter')
  await inspectPane(pane(1,'潮汐 六月版'))
  const pair=await inspectPane(pane(2,'潮汐 七月版'))
  await proof(start,'pair')
  await button(comparison,'替换第 1 位').click()
  await button(comparison,'候选 3 · 外场版').click()
  await visible(pane(1,'外场版'))
  await button(comparison,'放大').click()
  await visible(exact(pane(1,'外场版'),'150%'))
  await visible(exact(pane(2,'潮汐 七月版'),'150%'))
  await button(comparison,'联动缩放').click()
  await button(comparison,'放大').click()
  await visible(exact(pane(1,'外场版'),'200%'))
  await visible(exact(pane(2,'潮汐 七月版'),'150%'))
  await proof(start,'independent')
  await button(comparison,'替换第 2 位').click()
  await button(comparison,'适合窗口').click()
  await button(comparison,'单图切换').click()
  const single=await inspectPane(pane(2,'潮汐 七月版'))
  await proof(start,'single')
  const leave=performance.now()
  await start.keyboard.press('Escape')
  await hidden(comparison)
  requireThat(await compare.evaluate(el=>el===document.activeElement),'Compare focus did not return')
  record('T23 · same July poster in pair and single',{pair,single,returnMs:Math.round(performance.now()-leave)})
  await button(start,'取消选择').click()
  begin('T01 · find by manual evidence and select three in a different order')
  await findJuly(start)
  requireThat((await textbox(other, '搜索素材').inputValue()) === '', 'Session search leaked')
  const select = async title => {
    const box = role(start, 'checkbox', '选择 ' + title)
    await box.press('Space')
    requireThat(await box.isChecked(), 'Selection was not accepted')
  }
  await select('Tidal')
  await button(start, '清除搜索').click()
  await count(start, subjects.length)
  await select('Proof')
  await select('Blank')
  await proof(start, 'selection')
  await compare.press('Enter')
  await visible(pane(1,'潮汐 七月版'))
  await button(comparison,'候选 3 · Blank').click()
  await visible(pane(1,'Blank'))
  await button(comparison,'按选择顺序加入工作集').click()
  await textbox(start, '工作集名称').fill(setName)
  await button(start, '前移参考 2').click()
  const upgrade = start.getByRole('checkbox', { name: /升级到 v16/ })
  if (await upgrade.isVisible()) await upgrade.check()
  await proof(start, 'order')
  await button(start, '保存工作集').click()
  await hidden(textbox(start, '工作集名称'))
  const openSet = async page => {
    await button(page, '工作模式').click()
    await button(page, '打开工作集 ' + setName).click()
    const items = region(page, '工作参考交付').getByRole('button')
    await visible(button(page, '交付 Tidal'))
    requireThat((await items.allTextContents()).join() === ordered.map(s => '交付 ' + s).join(), 'Order changed')
    await proof(page, 'references')
  }
  async function batchCopies(page) {
    begin('T27 · prepare the restored references and check received files in work-set order')
    const review=role(page,'dialog','工作集 '+setName)
    const summary=exact(review,'批量交付')
    await summary.click()
    const batch=region(page,'批量交付核对')
    const rows=role(batch,'list','交付名单').getByRole('listitem')
    const ids=[3,1,4]
    await visible(rows.nth(2))
    requireThat(await rows.count()===3,'Unexpected delivery list size')
    for(const [i,title] of ordered.entries()) {
      const contents=await rows.nth(i).innerText()
      requireThat(contents.includes(title+'.png'),'Unexpected delivery order')
      requireThat(contents.includes('画布当前未显示')===(i!==1),'Unexpected hidden target')
    }
    await exact(rows.nth(1),'来源与使用条件').click()
    await visible(exact(rows.nth(1),'限内部校对'))
    await visible(rows.nth(1).getByText(/使用说明对应旧版本/))
    await exact(rows.nth(1),'来源与使用条件').click()
    await summary.scrollIntoViewIfNeeded()
    await proof(page,'delivery-list')
    const take=async position=>{
      const event=web.waitForEvent('download')
      await link(batch,'下载副本 '+position).click()
      const download=await event
      const file=await download.path()
      requireThat(file&&!(await download.failure()),'Browser download was incomplete')
      return file
    }
    const prepare=button(batch,'按名单准备副本')
    await prepare.click()
    await visible(batch.getByText('已准备 3/3 份副本 · 回执待核对 0 份',{exact:true}))
    if(page===web){
      const received=[]
      for(const [i,id] of ids.entries()){
        const file=await take(i+1)
        const sha256=await digest(file)
        requireThat(sha256===hashes[id],'Received the wrong original')
        await openInEditor(home,file,'original-'+(i+1),[source(id)],record)
        received.push(sha256)
      }
      record('T27 · browser received three ordered originals',{received})
    }else{
      for(const n of [1,2,3])await visible(button(batch,'打开副本 '+n))
      requireThat(await batch.getByRole('link').count()===0,'Desktop unexpectedly exposed a download action')
      record('T27 · desktop prepared three copies without requesting an external application')
    }
    await button(batch,'复制已准备清单').scrollIntoViewIfNeeded()
    await proof(page,'delivery-results')
    if(page===web)for(const format of ['zip','stitch','pdf']){
      begin('T27 · verify downloaded '+format)
      await button(batch,'重新选择交付内容').click()
      await role(batch,'combobox','批量交付内容').selectOption(format)
      await prepare.click()
      const file=await take(1)
      const sha256=await digest(file)
      await exact(batch,'核对内容摘要').click()
      await visible(exact(batch,'SHA-256 · '+sha256))
      if(format==='zip'){
        const entries=await readArchive(file)
        requireThat(entries.length===3&&entries.every((entry,i)=>entry.name===ordered[i]+'.png'&&entry.sha256===hashes[ids[i]]),'ZIP member mismatch')
        record('T27 · independently unpacked ordered ZIP entries',{sha256,entries})
      }else if(format==='stitch'){
        const decoded=await sharp(file).removeAlpha().raw().toBuffer({resolveWithObject:true})
        requireThat(decoded.info.width===768&&decoded.info.height===3240&&decoded.info.channels===3,'Unexpected composite size')
        const pixels=768*1080*3
        for(const [index,id] of ids.entries()){
          const rgb=await sharp(source(id)).removeAlpha().raw().toBuffer()
          requireThat(decoded.data.subarray(index*pixels,(index+1)*pixels).equals(rgb),'Composite image mismatch')
        }
        await openInEditor(home,file,'stitch',[file],record)
        record('T27 · decoded vertical PNG matches all three originals in order',{sha256,width:768,height:3240})
      }else{
        await checkPages(file,ids.map(source),home)
        await openInEditor(home,file,'pdf',ids.map(source),record)
        record('T27 · Core Graphics independently rendered all three PDF pages in order',{sha256,pages:3})
      }
      await exact(batch,'核对内容摘要').scrollIntoViewIfNeeded()
      await proof(page,'received-'+format)
    }
    await summary.click()
  }
  begin('T01 · read references from the second client')
  await openSet(other)
  await button(other, '返回工作模式').click()
  await button(other, '全部').click()
  begin('T04 · confirm tag and edit a notebook from both clients')
  for (const page of pages) await findJuly(page)
  await button(start,'查看 Tidal').click()
  const details = region(start, '素材详细分析')
  const tagInput = details.getByPlaceholder('搜索或输入后按回车快速添加标签...')
  await tagInput.fill('潮汐入选')
  await tagInput.press('Enter')
  await visible(exact(details,'潮汐入选'))
  await proof(start,'tagged')
  await button(start,'关闭素材详情').click()
  await button(other,'查看 Tidal').click()
  await visible(exact(region(other,'素材详细分析'),'潮汐入选'))
  await button(other,'关闭素材详情').click()
  const focus = page => role(page,'dialog','专注模式')
  const openNotes = async page => {
    await button(page,'查看 Tidal').press('Space')
    await visible(button(focus(page),'添加笔记'))
  }
  const saveNotes = async page => {
    await button(focus(page),'保存笔记').click()
    await visible(focus(page).getByText(/笔记已保存到当前素材库/))
  }
  const closeNotes = async page => {
    await button(focus(page),'关闭专注模式').click()
    await hidden(focus(page))
  }
  await openNotes(start)
  begin('T24 · inspect the exact original and return to the unmarked preview')
  await button(focus(start),'查看库内原件').click()
  await visible(focus(start).getByText(/库内原件.*768 × 1080/))
  await visible(focus(start).getByText(/^768 x 1080 \(png\)$/i))
  const originalPhoto = role(focus(start),'img','Tidal · 库内原件')
  requireThat(await originalPhoto.evaluate(img=>img.complete && img.naturalWidth===768 && img.naturalHeight===1080),'Unconfirmed original media')
  await button(focus(start),'原件像素 1:1').click()
  const bounds = await originalPhoto.boundingBox()
  requireThat(bounds && Math.abs(bounds.width-768)<1 && Math.abs(bounds.height-1080)<1,'Unexpected intrinsic size')
  await button(focus(start),'适应窗口').click()
  await proof(start,'focus-original')
  await button(focus(start),'返回受控预览').click()
  await visible(button(focus(start),'预览像素 1:1'))
  await button(focus(start),'添加笔记').click()
  await textbox(focus(start),'笔记名称').fill('月份在画面下缘')
  await saveNotes(start)
  await openNotes(other)
  await visible(button(focus(other),'切换 月份在画面下缘'))
  await textbox(focus(other),'笔记名称').fill('核对左下月份')
  await textbox(focus(start),'笔记名称').fill('核对七月原稿')
  await saveNotes(start)
  await button(focus(other),'保存笔记').click()
  await visible(button(focus(other),'保留草稿并载入最新笔记'))
  await proof(other,'revision-conflict')
  await button(focus(other),'保留草稿并载入最新笔记').click()
  const mergedNotes = async page => {
    await visible(button(focus(page),'切换 核对七月原稿'))
    await visible(button(focus(page),'切换 核对左下月份（冲突草稿）'))
  }
  await mergedNotes(other)
  await saveNotes(other)
  await closeNotes(other)
  await closeNotes(start)
  await openNotes(start)
  await mergedNotes(start)
  await proof(start,'conflict-readback')
  await closeNotes(start)
  begin('T06 · locate an out-of-scope reference and return to the July search')
  await button(start,'查看 Tidal').click()
  await visible(region(start,'素材详细分析'))
  await visible(exact(start,'当前未显示 2 份'))
  await openSet(start)
  await role(start,'dialog','工作集 '+setName).getByRole('button',{name:'在资料库检查'}).first().click()
  await visible(role(region(start,'素材详细分析'),'img','Proof'))
  await proof(start,'located-reference')
  if(idle){
    const left=performance.now()
    begin('T06 · leave the located reference untouched for twenty minutes')
    await start.waitForTimeout(1200000)
    record('T06 · actual idle duration',{elapsedMs:Math.round(performance.now()-left)})
  }
  await button(start,'后退').click()
  await count(start,1)
  requireThat(await textbox(start,'搜索素材').inputValue()==='七月版','Previous query missing')
  await visible(exact(start,'当前未显示 2 份'))
  await visible(exact(region(start,'素材编辑工具'),'潮汐 七月版'))
  if(idle)await visible(exact(start,'上次结果已到期，已按原条件重新查询，内容可能变化。'))
  const returned = button(start,'查看 Tidal')
  await returned.evaluate(button=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const focused = await returned.evaluate(button=>button===document.activeElement)
  record('T06 · return before selection review',{focused, idle})
  requireThat(focused,'July trigger did not regain keyboard focus')
  await button(start,'核对已选素材').click()
  const selection=role(start,'dialog','核对已选素材')
  const selectedNames=await selection.getByRole('strong').allTextContents()
  requireThat(selectedNames.join() === 'Tidal,Proof,Blank','Selection order changed')
  await proof(start,'selection-readback')
  await button(selection,'完成').click()
  await button(start,'关闭素材详情').click()
  await openSet(start)
  await button(start,'交付 Tidal').click()
  await visible(region(start,'交付文件'))
  begin('T01 · trash and restore the chosen version')
  await findJuly(other)
  await button(other, '查看 Tidal').click()
  await button(other, '移到回收站').click()
  await button(other, '确认移到回收站').click()
  await hidden(button(other, '确认移到回收站'))
  await button(other, '回收站').click()
  await visible(button(other, '恢复素材'))
  await proof(other, 'recoverable')
  await hidden(button(start,'交付 Tidal'))
  await hidden(button(start,'准备交付副本'))
  await proof(start,'unavailable-reference')
  await button(start,'返回工作模式').click()
  await button(start,'全部').click()
  await button(other, '恢复素材').click()
  await hidden(button(other, '恢复素材'))
  await button(other, '全部').click()
  await requery(other, subjects.length)
  await findJuly(other)
  await openNotes(other)
  await mergedNotes(other)
  await closeNotes(other)
  begin('T01 · close and reopen with both clients connected')
  await link(start, '资料库管理').click()
  await button(start, '关闭素材库').click()
  for (const page of pages) await visible(button(page, '重新打开上次素材库'))
  begin('T02 · back up a closed library and verify the archive')
  const selectDirectory = async (...folders) => {
    for (const folder of folders) await button(start, '打开文件夹 ' + folder).click()
    await button(start, '选择此文件夹').click()
  }
  await exact(start,'完整备份与恢复').click()
  await button(start,'备份上次素材库').click()
  await selectDirectory('backup-location')
  const status = role(start,'status','副本核对结果')
  await visible(exact(status,'备份已核对'))
  const archive = await status.getByText(/^DAM-Backup-/).innerText()
  const seal = await status.getByText(/^清单 SHA-256/).innerText()
  await proof(start,'archive')
  begin('T02 · restore to a new directory and open through the normal picker')
  await button(start,'从完整备份恢复').click()
  await selectDirectory('backup-location',archive)
  await selectDirectory('restore-location')
  await visible(exact(status,'恢复副本已核对，待打开'))
  const restored = await status.getByText(/^DAM-Restored-/).innerText()
  requireThat(await status.getByText(/^清单 SHA-256/).innerText() === seal,'Archive receipt changed')
  await proof(start,'restored')
  const restoredLibrary = join(home,'restore-location',restored)
  await verifyOriginals(restoredLibrary)
  const originalDb = join(library,'.dam','library.sqlite')
  const closedHash = await digest(originalDb)
  await button(start,'打开已有素材库').click()
  await selectDirectory('restore-location',restored)
  begin('T02 · check restored work set, original receipt and source integrity')
  for (const page of pages) {
    await count(page, subjects.length)
    requireThat((await textbox(page, '搜索素材').inputValue()) === '', 'Query survived close')
  }
  for (const page of pages) {
    if (page === other) {
      begin('T02 · refresh the second client after the first client prepared its deliveries')
      await requery(page, subjects.length)
    }
    await openPalette(page,adjusted,'color-restored')
    await button(page,'全部').click()
    await count(page,subjects.length)
    await openSmartFilter(page, tidalCaptions, 'smart-filter-restored')
    await findJuly(page)
    begin('T27 · verify the restored usage note is still bound to its original revision')
    await button(page,'查看 Tidal').click()
    const inspector=region(page,'素材详细分析')
    await exact(inspector,'来源与使用条件').click()
    await visible(exact(inspector,'PIER 09 Studio'))
    await visible(exact(inspector,'限内部校对'))
    await visible(exact(inspector,'内部核对单 HD-07'))
    await visible(inspector.getByText(/使用说明对应旧版本/))
    await visible(exact(inspector,'待核对'))
    await exact(inspector,'核对原件版本').click()
    await visible(exact(inspector,'本次读取时原件摘要一致。'))
    await visible(exact(inspector,'入库 SHA-256 · '+hashes[1]))
    await exact(inspector,'内部核对单 HD-07').scrollIntoViewIfNeeded()
    await proof(page,'usage-restored')
    await button(page,'关闭素材详情').click()
    await openNotes(page)
    await mergedNotes(page)
    await closeNotes(page)
    await openSet(page)
    await batchCopies(page)
    await button(page, '交付 Tidal').click()
    const panel = region(page, '交付文件')
    requireThat(await role(panel, 'combobox', '交付内容').inputValue() === 'original', 'Wrong output mode')
    await button(panel, '准备交付副本').click()
    if (page === web) {
      const download = page.waitForEvent('download')
      await link(panel, '下载交付副本').click()
      const received = await (await download).path()
      requireThat(received && await digest(received) === hashes[1], 'Incorrect delivered version')
      record('T01 · browser received exact July bytes', { sha256: hashes[1] })
    } else {
      await visible(button(panel, '清理这份交付副本'))
      record('T01 · desktop copy prepared, external receipt untested')
    }
    await proof(page, 'delivery')
    begin('T28 · check the July mask against the unmodified source on both clients')
    await role(panel,'combobox','交付内容').selectOption('processed-image')
    const prepare=button(panel,'准备交付副本')
    const preview=button(panel,'预览处理结果')
    const after=role(panel,'img','处理结果预览')
    requireThat(await prepare.isDisabled(),'The July output was not held for preview')
    await preview.click()
    await visible(after)
    const mark=async(x,y,w,h)=>{
      for(const [name,value] of [['起点横向',x],['起点纵向',y],['宽度',w],['高度',h]])
        await role(panel,'spinbutton','标记'+name+'百分比').fill(String(value))
      await button(panel,'添加标记').press('Enter')
    }
    await mark(68,90,30,8)
    await role(panel,'combobox','标记方式').selectOption('outline')
    await mark(2,3,60,16)
    await button(panel,'撤销上一步处理').click()
    await visible(panel.getByText(/遮挡 1 处 · 框线 0 处/))
    await button(panel,'添加标记').click()
    requireThat(await prepare.isDisabled(),'Modified poster kept a valid delivery action')
    await preview.click()
    await visible(after)
    await after.scrollIntoViewIfNeeded()
    await proof(page,'processed-july-review')
    await prepare.click()
    await panel.getByText('核对来源与处理范围',{exact:true}).click()
    await visible(exact(panel,hashes[1]))
    if(page===web){
      const download=web.waitForEvent('download')
      await link(panel,'下载交付副本').click()
      const path=await (await download).path()
      const result=await sharp(path).metadata()
      requireThat(result.width===768&&result.height===1080&&result.format==='png'&&
        !result.exif&&!result.iptc&&!result.icc&&!result.xmp&&(result.pages??1)===1,'Unexpected poster output metadata')
      const received=await sharp(path).ensureAlpha().raw().toBuffer()
      const before=await sharp(source(1)).ensureAlpha().raw().toBuffer()
      const point=(x,y)=>[...received.subarray(4*(y*768+x),4*(y*768+x+1))]
      for(let y=972;y<1059;y++)for(let x=522;x<753;x++)
        requireThat(point(x,y).join()==='16,16,16,255','PIER 09 masking is incomplete')
      requireThat(point(15,32).join()==='255,89,52,255','Annotation not delivered')
      for(let y=950;y<1079;y++){
        const offset=y*768*4
        requireThat(received.subarray(offset,offset+450*4).equals(before.subarray(offset,offset+450*4)),'July date or unmarked area affected')
      }
      const sha256=await digest(path)
      await visible(exact(panel,sha256))
      record('T28 · decoded marked poster',{sha256,source:hashes[1],maskedPixels:231*87})
    }else{
      await visible(button(panel,'清理这份交付副本'))
      record('T28 · desktop generated poster, external receiver not invoked')
    }
    await proof(page,'processed-july-receipt')
    await button(page, '返回工作模式').click()
    await button(page, '全部').click()
  }
  await findJuly(start)
  await button(start,'查看 Tidal').click()
  const edited=region(start,'素材编辑工具')
  await exact(edited,'潮汐 七月版').hover()
  await button(edited,'编辑描述').click()
  await textbox(edited,'素材描述').fill('潮汐 七月版 恢复核对')
  await button(edited,'保存').click()
  await visible(exact(edited,'潮汐 七月版 恢复核对'))
  await button(start,'关闭素材详情').click()
  await textbox(other,'搜索素材').fill('恢复核对')
  await count(other,1)
  await visible(other.getByRole('article').getByText('人工描述：潮汐 七月版 恢复核对'))
  await proof(other,'restored-edit')
  requireThat(await digest(originalDb)===closedHash,'Original database changed')
  await verifyOriginals(restoredLibrary)
  await verifyOriginals(library)
}
