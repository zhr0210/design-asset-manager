import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'
import * as C from '../../shared/contracts/work-set.contract'
import type {createWorkWindowController} from '../work-mode/work-window-controller'
import type {MainIpcHandleRegistrar} from './ipc-registrar'
export function registerWorkSetIpc(input:{controller:ReturnType<typeof createWorkWindowController>;isMain:(event:IpcMainInvokeEvent)=>boolean;handle:MainIpcHandleRegistrar}){
 const denied={success:false,error:'当前窗口没有此操作权限。',code:'UNTRUSTED_SENDER'}
 for(const [channel,operation]of [[C.WORK_SET_READ,input.controller.read],[C.WORK_SET_WRITE,input.controller.write],[C.WORK_WINDOWS_LIST,input.controller.windows],[C.WORK_WINDOWS_CONTROL,input.controller.control],[C.WORK_WINDOW_OPEN,input.controller.open],[C.WORK_WINDOW_RESTORE,input.controller.restore],[C.WORK_WINDOW_RECOVER,input.controller.recover],[C.WORK_WINDOW_HIDE_MAIN,input.controller.hideMain]] as const)input.handle(channel,(event,request)=>input.isMain(event)?operation(request):denied)
 input.handle(C.WORK_WINDOW_INSPECT,event=>input.controller.inspect(event))
 input.handle('work-window:member',(event,request)=>input.controller.memberTools(event,request))
 input.handle(C.WORK_WINDOW_ACTION,(event,request)=>input.controller.act(event,request))
 input.handle(C.WORK_WINDOW_NOTE_READ,(event,request)=>input.controller.notebookRead(event,request))
 input.handle(C.WORK_WINDOW_NOTE_SAVE,(event,request)=>input.controller.notebookSave(event,request))
 for(const [channel,method]of [['work-window:media-read',input.controller.nativeMediaRead],['work-window:media-write',input.controller.nativeMediaWrite],['work-window:media-cancel',input.controller.nativeMediaCancel],['work-window:list-files',input.controller.nativeListFiles],['work-window:review-image',input.controller.nativeReviewImage],['work-window:file-handoff',input.controller.nativeHandoff],['work-window:open-file',input.controller.nativeOpenFile],['work-window:drag-file',input.controller.nativeDrag],['work-window:drag-files',input.controller.nativeDragFiles]] as const)input.handle(channel,(event,request)=>method(event,request))
}
