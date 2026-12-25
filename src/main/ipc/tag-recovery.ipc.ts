import { workspaceOwner } from '../local-host/client-context'
import * as C from '../../shared/contracts/tag-recovery.contract'
import {tagExecutionMessage} from '../independent-tags/tag-execution-controller'
import type {createTagRecoveryController} from '../independent-tags/tag-recovery-controller'
import type {MainIpcHandleRegistrar} from './ipc-registrar'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'
export function registerTagRecoveryIpc(deps:{controller?:ReturnType<typeof createTagRecoveryController>;isMain(event:IpcMainInvokeEvent):boolean;handle:MainIpcHandleRegistrar}){
 const bind=(channel:string,action:(owner:string,input:any)=>unknown)=>deps.handle(channel,async(event,input)=>{
  try{
   if(!deps.controller)throw Error('TAG_RECOVERY_UNAVAILABLE')
   if(!deps.isMain(event))throw Error('TAG_INTENT_SCOPE_EXPIRED')
   return{ok:true,value:await action(workspaceOwner(event),input)}
  }catch(error){return{ok:false,error:tagExecutionMessage(error)}}
 })
 bind(C.TAG_RECOVERY_LIST,(o,i)=>deps.controller!.list(o,i));bind(C.TAG_RECOVERY_PREPARE,(o,i)=>deps.controller!.prepare(o,i));bind(C.TAG_RECOVERY_RECEIPT,(o,i)=>deps.controller!.receipt(o,i))
}
