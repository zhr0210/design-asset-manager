import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fileDigest = file => digest(fs.readFileSync(file))

export function editorCommand(binary,home,args) {
  if (!path.isAbsolute(binary) || !path.isAbsolute(home)) throw Error('Explicit executable and isolated home required')
  for (const child of ['tmp','profile','.cache','.config']) fs.mkdirSync(path.join(home,child),{recursive:true,mode:0o700})
  const start=performance.now()
  const result=spawnSync(binary,args,{timeout:30_000,maxBuffer:1024*1024,encoding:'utf8',
    env:{HOME:home,CFFIXED_USER_HOME:home,XDG_CACHE_HOME:path.join(home,'.cache'),XDG_CONFIG_HOME:path.join(home,'.config'),
      INKSCAPE_PROFILE_DIR:path.join(home,'profile'),PATH:'/usr/bin:/bin',TMPDIR:path.join(home,'tmp'),LANG:'en_US.UTF-8'}})
  if (result.status!==0) throw Error('Editor did not complete ('+result.status+').')
  return {stdout:result.stdout,diagnostics:result.stderr.trim().split('\n').filter(Boolean).length,ms:performance.now()-start}
}

// Only operated on isolated, checked, generated fixtures. Never treat a user file as an action source.
export async function editTracedPath(binary,home,file,edited) {
  if (fs.existsSync(edited) || /[;\r\n]/.test(edited)) throw Error('Expected an unused fixture output')
  const original=fileDigest(file)
  const query=editorCommand(binary,home,[file,'--query-all'])
  const pathIds = new Set([...fs.readFileSync(file,'utf8').matchAll(/<path id="([\w-]+)"/g)].map(match=>match[1]))
  const needsConversion=!pathIds.size
  if (needsConversion) {
    for (const match of fs.readFileSync(file,'utf8').matchAll(/<circle id="([\w-]+)"/g)) pathIds.add(match[1])
  }
  const nodes=query.stdout.trim().split('\n').map(line=>line.split(','))
    .filter(([id])=>pathIds.has(id) && /^[a-zA-Z][\w-]*-\d+$/.test(id))
    .sort((a,b)=>Number(b[3])*Number(b[4])-Number(a[3])*Number(a[4]))
  const first=nodes[0]
  if (!first) throw Error('No selectable path id')
  const [id]=first
  const shape='M 5 7 L 68 11 L 23 83 Z'
  const action=editorCommand(binary,home,[file,'--actions=select-by-id:'+id+(needsConversion?';object-to-path':'')+';object-set-attribute:d,'+shape+
    ';export-filename:'+edited+';export-plain-svg;export-do'])
  const reopened=editorCommand(binary,home,[edited,'--query-all'])
  const changed=reopened.stdout.trim().split('\n').map(line=>line.split(',')).find(row=>row[0]===id)
  if (!changed || Number(changed[3])!==63 || Number(changed[4])!==76 ||
      !fs.readFileSync(edited,'utf8').includes('d="'+shape+'"') || original!==fileDigest(file)) throw Error('Path edit did not persist')
  const removed=fs.readFileSync(edited,'utf8')
  if (/<(?:image|script|use|foreignObject)\b|(?:xlink:)?href\s*=/i.test(removed)) throw Error('Unexpected editor content')
  const render=async source=>sharp(source,{limitInputPixels:1024*1024}).ensureAlpha().raw().toBuffer()
  const before=await render(file),after=await render(edited)
  if (before.length!==after.length) throw Error('Editor changed dimensions')
  let altered=0
  for (let i=0;i<before.length;i+=4) if (before.readUInt32LE(i)!==after.readUInt32LE(i)) altered++
  if (!altered) throw Error('Editor output had no visible change')
  return {pathId:id,needsConversion,priorBox:first.slice(1),newBox:changed.slice(1),changedPixels:altered,original,modified:fileDigest(edited),
    ms:query.ms+action.ms+reopened.ms,diagnostics:query.diagnostics+action.diagnostics+reopened.diagnostics}
}
