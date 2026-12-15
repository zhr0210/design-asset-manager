import type { MainIpcHandleRegistrar } from './ipc-registrar'
import type { MainInvokeContext } from '../local-host/client-context'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import { validateWorkScope, workRecord, workId } from '../../shared/contracts/work-set.contract'

export function registerWorkMediaIpc({host,handle,isMain}:{
  host: ActiveLibraryHost
  handle: MainIpcHandleRegistrar
  isMain(event: MainInvokeContext): boolean
}) {
  for (const name of ['status','enable'] as const) {
    handle('work-media:'+name, async (event,value) => {
      if (!isMain(event)) return {success:false,error:'当前会话没有此操作权限。',code:'UNTRUSTED_SENDER'}
      try {
        if (name === 'status') return {success:true,value:await host.workMediaStatus(validateWorkScope(value))}
        const r = workRecord(value,['libraryIdentity','generation','sessionToken','expectedSchemaVersion','allowUpgrade'])
        const scope = validateWorkScope({libraryIdentity:r.libraryIdentity,generation:r.generation})
        if (typeof r.allowUpgrade !== 'boolean' || !Number.isInteger(r.expectedSchemaVersion)) throw Error('视频存储升级参数无效。')
        await host.enableWorkMedia({...scope,sessionToken:workId(r.sessionToken),allowUpgrade:r.allowUpgrade,expectedSchemaVersion:Number(r.expectedSchemaVersion)})
        return {success:true,value:await host.workMediaStatus(scope)}
      } catch (error) {
        return {success:false,error:error instanceof Error ? error.message : '视频收录准备失败。'}
      }
    })
  }
}
