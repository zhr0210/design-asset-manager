import type {AssetSearchScope} from '../../shared/contracts/asset-search.contract'
import type Database from 'better-sqlite3'
import {readAssets} from '../library-lifecycle/active-library-asset-queries'
import {assetInAiFolder} from '../../shared/workflows/ai-folders.workflow'
function hasFolderTable(database:Database.Database){
 return Boolean(database.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='library_folder_assets'").get())
}
export function hasFolderAssignments(database:Database.Database){
 return hasFolderTable(database)&&Boolean(database.prepare('SELECT 1 FROM library_folder_assets LIMIT 1').get())
}
/** Host-owned membership, checked again before returning frozen search hits. */
export function searchFolderMembers(database:Database.Database,{folderId,aiFolderId,unclassified}:AssetSearchScope,ids:readonly string[]):Set<string>{
 if(!ids.length)return new Set()
 let members=new Set(ids)
 if (unclassified && folderId) return new Set()
 if (unclassified && hasFolderTable(database)) {
   const assigned = database.prepare(`SELECT DISTINCT asset_id FROM library_folder_assets WHERE asset_id IN (${ids.map(()=>'?').join(',')})`)
     .pluck().all(...ids) as string[]
   for (const id of assigned) members.delete(id)
 }
 if(folderId){
  if(!hasFolderTable(database))return new Set()
  members=new Set((database.prepare(`SELECT asset_id AS id FROM library_folder_assets WHERE folder_id=? AND asset_id IN (${ids.map(()=>'?').join(',')})`).all(folderId,...ids) as {id:string}[]).map(v=>v.id))
 }
 if(aiFolderId)members=new Set(readAssets(database,[...members]).filter(asset=>assetInAiFolder(asset,aiFolderId)).map(asset=>asset.id))
 return members
}
