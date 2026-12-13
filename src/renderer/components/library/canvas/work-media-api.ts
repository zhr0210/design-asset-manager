import type { WorkMediaScope, WorkMediaSnapshot, WorkMediaWrite, WorkHandoffRequest, WorkHandoffReceipt, WorkImageReview } from '../../../../shared/contracts/work-media.contract';
import type { WorkResult } from '../../../../shared/contracts/work-set.contract';
import { getWorkspaceClient, requireWorkspaceClient, workspaceMediaUrl } from '../../../workspace-client';
export interface WorkMediaActions {
    readonly downloadOnly?: boolean;
    acknowledgeUnknown?(request:WorkHandoffRequest):void;
    read(input: WorkMediaScope): Promise<WorkResult<WorkMediaSnapshot>>;
    write(input: WorkMediaWrite): Promise<WorkResult<WorkMediaSnapshot>>;
    cancel(): Promise<WorkResult<{
        message: string;
    }>>;
    reviewImage?(input: WorkHandoffRequest): Promise<WorkResult<WorkImageReview>>;
    handoff(input: WorkHandoffRequest): Promise<WorkResult<WorkHandoffReceipt>>;
    open?: (id: string) => Promise<WorkResult<WorkHandoffReceipt>>;
    list?: (scope: WorkMediaScope) => Promise<WorkResult<WorkHandoffReceipt[]>>;
    clear?: (id: string) => Promise<WorkResult<{
        message: string;
    }>>;
    drag?: (id: string) => Promise<WorkResult<{
        message: string;
    }>>;
}
export const workspaceWorkMediaActions: WorkMediaActions = {
    get downloadOnly(){return !getWorkspaceClient()?.workSets?.nativeFiles},
    get open(){return getWorkspaceClient()?.workSets?.nativeFiles?.open},
    get drag(){return getWorkspaceClient()?.workSets?.nativeFiles?.drag},
    list: scope => requireWorkspaceClient().workSets.listHandoffs(scope),
    read: scope => requireWorkspaceClient().workSets.mediaRead(scope),
    write: input => requireWorkspaceClient().workSets.mediaWrite(input), cancel: () => requireWorkspaceClient().workSets.mediaCancel(),
    reviewImage: input => requireWorkspaceClient().workSets.reviewImage(input),
    handoff: input => requireWorkspaceClient().workSets.fileHandoff(input), clear: id => requireWorkspaceClient().workSets.clearHandoff(id)
};
export function workMediaUrl(scope: WorkMediaScope, frameId?: string): string {
    const parts = [scope.libraryIdentity, scope.generation, scope.setId, scope.assetId, ...(frameId ? [frameId] : [])].map(encodeURIComponent).join('/');
    return workspaceMediaUrl('dam-workmedia://media/' + parts);
}
export const mediaDraftId = (scope: WorkMediaScope) => scope.setId + '~' + scope.assetId;
