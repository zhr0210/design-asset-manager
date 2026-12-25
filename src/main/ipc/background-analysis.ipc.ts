import { workspaceOwner } from '../local-host/client-context'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'
import type {MainIpcHandleRegistrar} from './ipc-registrar'
import {backgroundMessage,type createBackgroundAnalysisController} from '../background-analysis/background-analysis-controller'
export function registerBackgroundAnalysisIpc(deps:{onMutate?():void;controller?:ReturnType<typeof createBackgroundAnalysisController>;isMain(e:IpcMainInvokeEvent):boolean;handle:MainIpcHandleRegistrar}){
 const bind=(name:string,action:(owner:string,input:any)=>unknown)=>deps.handle('background-analysis:'+name,async(event,input)=>{
  try{
   if(!deps.controller)throw Error('BACKGROUND_UNAVAILABLE')
   if(!deps.isMain(event))throw Error('BACKGROUND_SCOPE_EXPIRED')
   if(name==='change'||name==='confirm')deps.onMutate?.()
   return{ok:true,value:await action(workspaceOwner(event),input)}
  }catch(e){return{ok:false,error:backgroundMessage(e)}}
 })
 bind('read',(o,i)=>deps.controller!.read(o,i));bind('prepare',(o,i)=>deps.controller!.prepare(o,i));bind('confirm',(o,i)=>deps.controller!.confirm(o,i));bind('discard',(o,i)=>deps.controller!.discard(o,i));bind('change',(o,i)=>deps.controller!.change(o,i))
 bind('prepare-execution',(o,i)=>deps.controller!.prepareExecution(o,i));bind('confirm-execution',(o,i)=>deps.controller!.confirmExecution(o,i));bind('recover',(o,i)=>deps.controller!.recover(o,i))
}
