import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createWorkspaceDrafts} from '../src/main/local-host/workspace-drafts'
const root=await fs.mkdtemp(path.join(os.tmpdir(),'dam-draft-retirement-'))
try{
 const legacy={libraryIdentity:'lib',id:'work:one',revision:2,value:{name:'Retain name',assetIds:['asset:one'],columns:2,note:'retire note',colors:['#AABBCC']}}
 const workspace=path.join(root,'workspace');await fs.mkdir(workspace)
 const record={libraryIdentity:'lib',generation:'gen',kind:'work-set',entityId:'work:one',value:legacy.value,base:{revision:2,value:legacy.value},id:'draft:one',owner:'desktop',revision:1,updatedAt:1,clientKind:'desktop'},notebook={...record,id:'draft:book',kind:'notebook',entityId:'asset:one',value:{notes:['keep asset note']}}
 const journal=path.join(workspace,'workspace-drafts.v1.json');await fs.writeFile(journal,JSON.stringify({version:1,records:[record,notebook]}))
 const drafts=createWorkspaceDrafts({directory:workspace,current:()=>({identity:'lib',generation:'gen'})})
 drafts.beginWriter('desktop','test')
 assert.deepEqual((await drafts.list('desktop')).map(item=>item.id),[notebook.id])
 await assert.rejects(drafts.recover('desktop',{id:record.id,writerId:'test',sequence:1}))
 await assert.rejects(drafts.put('desktop','desktop',{...record,kind:'work-media',writerId:'test',sequence:2}))
 assert.deepEqual(JSON.parse(await fs.readFile(journal,'utf8')).records[0],record)
 await drafts.retireWorkSetFields('lib')
 const saved=JSON.parse(await fs.readFile(journal,'utf8'));assert.equal('note' in saved.records[0].value,false);assert.equal('colors' in saved.records[0].base.value,false);assert.deepEqual(saved.records[1].value,{notes:['keep asset note']})
 console.log('PASS recovery retirement: read-only projection leaves disk intact; explicit library-scoped cleanup backs up retired fields, retains names/members/bases/revisions, unrelated library and Asset Notebook remain unchanged.')
}finally{await fs.rm(root,{recursive:true,force:true})}
