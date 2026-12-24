import type { WorkScope, WorkSetSource } from './work-set.contract';
import { workId, workRecord, workRevision, validateWorkScope, validateWorkSources } from './work-set.contract';
export interface ReferenceFrame {
    requestId: string;
    id: string;
    assetId: string;
    sourceGeneration: string;
    requestedTicks: number;
    actualTicks: number;
    timeBase: 10000000;
    position: number;
    note: string;
    pngSha256: string;
    createdAt: string;
    method: string;
    transform: string;
}
export interface WorkMediaSnapshot {
    schemaVersion: number;
    sessionToken: string;
    setRevision: number;
    revision: number;
    assetId: string;
    sourceGeneration: string;
    sourceUrl: string;
    positionTicks: number;
    selectedFrameId: string | null;
    durationTicks: number | null;
    frames: ReferenceFrame[];
}
export type WorkMediaScope = WorkScope & {
    setId: string;
    assetId: string;
};
export type WorkMediaWrite = WorkMediaScope & {
    sessionToken: string;
    expectedRevision: number;
    command: {
        kind: 'enable';
        allowUpgrade: boolean;
        expectedSchemaVersion: number;
    } | {
        kind: 'capture';
        requestId: string;
        requestedTicks: number;
    } | {
        kind: 'save';
        sourceUrl: string;
        positionTicks: number;
        selectedFrameId: string | null;
        frames: Array<{
            id: string;
            note: string;
        }>;
    } | {
        kind: 'remove';
        frameId: string;
    };
};
export type WorkMediaFile = WorkMediaScope & {
    frameId?: string;
};
export interface WorkImageRect { x: number; y: number; width: number; height: number }
export interface WorkImageAnnotation extends WorkImageRect { kind: 'redact' | 'outline'; color: string }
export interface WorkImageOcrSource { evidenceId: string; revision: number }
export interface WorkImageReview {
    digest: string;
    sha256: string;
    sourceSha256: string;
    sourceWidth: number;
    sourceHeight: number;
    image: WorkHandoffImageResult;
    sourcePng: string;
    outputPng: string;
    frameTicks?: number;
    positions?: WorkImageOcrSource & { blocks: Array<{ text: string; rect: WorkImageRect }> };
}
export interface WorkImageTransform {
    /** Rectangles cover the auto-oriented source, before user rotation, mirror and crop. */
    annotations?: WorkImageAnnotation[];
    ocr?: WorkImageOcrSource;
    rotation?: 0 | 90 | 180 | 270;
    mirror?: boolean;
    /** Normalized on the rotated and mirrored frame. */
    crop?: WorkImageRect;
    format: 'png' | 'jpeg' | 'webp';
    /** PNG is lossless: this setting is accepted but is not applied to PNG. */
    quality: number;
    resize?: { fit: 'inside'; width: number; height: number };
    stripMetadata: boolean;
}
export interface WorkHandoffImageResult {
    width: number;
    height: number;
    format: WorkImageTransform['format'];
    hasAlpha: boolean;
    autoOriented: true;
    qualityApplied: boolean;
    jpegAlphaFlattened: boolean;
    metadataPolicy: 'stripped' | 'partial';
    /** Actual output blocks only; this does not promise all source metadata survived. */
    retainedMetadata: Array<'exif' | 'icc' | 'iptc' | 'xmp'>;
}
export type WorkHandoffKind = 'original' | 'preview' | 'compatible-png' | 'reference-frame' | 'processed-image' | 'zip' | 'pdf' | 'stitch' | 'ocr-text';
export type BatchOutputKind = Extract<WorkHandoffKind,'original'|'ocr-text'|'zip'|'pdf'|'stitch'>
export interface BatchDelivery {
    requestId:string
    setRevision:number
    position:number
    ocr?: {evidenceId:string;revision:number}
}
export type WorkHandoffRequest = WorkMediaScope & {
    batch?:BatchDelivery
    kind: WorkHandoffKind;
    frameId?: string;
    imageTransform?: WorkImageTransform;
    reviewDigest?: string;
    assetIds?: string[];
    expectedSources?: WorkSetSource[];
    composition?:{direction:'vertical'|'horizontal';gap:number;scale?:'original'|'uniform'};
    action: 'prepare' | 'open';
};
export interface WorkHandoffReceipt {
    batchRequestId?:string;
    unavailable?: string;
    id: string;
    fileName: string;
    bytes: number;
    sha256: string;
    kind: WorkHandoffKind;
    status: 'prepared' | 'open-requested' | 'open-rejected';
    message: string;
    image?: WorkHandoffImageResult;
    processing?: {
        sourceSha256:string;
        sourceWidth:number;
        sourceHeight:number;
        frameTicks?:number;
        transform: WorkImageTransform;
        operations:string[];
    };
    archive?: { count: number; items: Array<{ fileName: string; bytes: number; sha256: string }> };
}
export const WORK_MEDIA_READ = 'work-media:read', WORK_MEDIA_WRITE = 'work-media:write', WORK_MEDIA_CANCEL = 'work-media:cancel', WORK_FILE_HANDOFF = 'work-files:handoff';
export function validateWorkMediaScope(value: unknown): WorkMediaScope {
    const r = workRecord(value, ['libraryIdentity', 'generation', 'setId', 'assetId']);
    return { ...validateWorkScope({ libraryIdentity: r.libraryIdentity, generation: r.generation }), setId: workId(r.setId), assetId: workId(r.assetId) };
}
export function validateWorkSourceUrl(value: unknown): string {
    if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020]/.test(value))
        throw Error('来源网址无效，请使用不含登录信息的公开 HTTP(S) 地址。');
    if (!value)
        return '';
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash || url.search)
        throw Error('来源网址不能包含账号、查询参数或认证信息，请填写公开页面地址。');
    return url.href;
}
const ticks = (value: unknown) => { if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) >= 3600 * 1e7)
    throw Error('视频时间无效。'); return Number(value); };
export function validateWorkMediaWrite(value: unknown): WorkMediaWrite {
    const r = workRecord(value, ['libraryIdentity', 'generation', 'setId', 'assetId', 'sessionToken', 'expectedRevision', 'command']);
    const scope = validateWorkMediaScope({ libraryIdentity: r.libraryIdentity, generation: r.generation, setId: r.setId, assetId: r.assetId });
    if (!Number.isSafeInteger(r.expectedRevision) || Number(r.expectedRevision) < 0)
        throw Error('视频参考版本无效。');
    const base = { ...scope, sessionToken: workId(r.sessionToken), expectedRevision: Number(r.expectedRevision) }, c = workRecord(r.command, ['kind', 'allowUpgrade', 'expectedSchemaVersion', 'requestId', 'requestedTicks', 'sourceUrl', 'positionTicks', 'selectedFrameId', 'frames', 'frameId']);
    if (c.kind === 'enable') {
        workRecord(c, ['kind', 'allowUpgrade', 'expectedSchemaVersion']);
        if (typeof c.allowUpgrade !== 'boolean')
            throw Error('请确认视频存储升级。');
        return { ...base, command: { kind: 'enable', allowUpgrade: c.allowUpgrade, expectedSchemaVersion: workRevision(c.expectedSchemaVersion) } };
    }
    if (c.kind === 'capture') {
        workRecord(c, ['kind', 'requestId', 'requestedTicks']);
        return { ...base, command: { kind: 'capture', requestId: workId(c.requestId), requestedTicks: ticks(c.requestedTicks) } };
    }
    if (c.kind === 'remove') {
        workRecord(c, ['kind', 'frameId']);
        return { ...base, command: { kind: 'remove', frameId: workId(c.frameId) } };
    }
    if (c.kind === 'save') {
        workRecord(c, ['kind', 'sourceUrl', 'positionTicks', 'selectedFrameId', 'frames']);
        if (!Array.isArray(c.frames) || c.frames.length > 100)
            throw Error('每份视频最多100张参考帧。');
        const frames = c.frames.map(frame => { const f = workRecord(frame, ['id', 'note']); if (typeof f.note !== 'string' || f.note.length > 4000)
            throw Error('参考帧备注过长。'); return { id: workId(f.id), note: f.note }; });
        if (new Set(frames.map(f => f.id)).size !== frames.length)
            throw Error('参考帧顺序无效。');
        return { ...base, command: { kind: 'save', sourceUrl: validateWorkSourceUrl(c.sourceUrl), positionTicks: ticks(c.positionTicks), selectedFrameId: c.selectedFrameId === null ? null : workId(c.selectedFrameId), frames } };
    }
    throw Error('视频操作无效。');
}
export function validateWorkHandoff(value: unknown): WorkHandoffRequest {
    const r = workRecord(value, ['libraryIdentity', 'generation', 'setId', 'assetId', 'kind', 'frameId', 'imageTransform', 'assetIds', 'composition','action','expectedSources','reviewDigest','batch']);
    const scope = validateWorkMediaScope({ libraryIdentity: r.libraryIdentity, generation: r.generation, setId: r.setId, assetId: r.assetId });
    if (typeof r.kind !== 'string' || typeof r.action !== 'string' || !['original', 'preview', 'compatible-png', 'reference-frame', 'processed-image', 'zip','pdf','stitch','ocr-text'].includes(r.kind) || !['prepare', 'open'].includes(r.action) || (r.kind === 'reference-frame' && r.frameId === undefined) || (r.frameId !== undefined && r.kind !== 'reference-frame' && r.kind !== 'processed-image') || (r.kind === 'processed-image') !== (r.imageTransform !== undefined) || (['zip','pdf','stitch'].includes(r.kind)) !== (r.assetIds !== undefined) || (r.kind==='stitch') !== (r.composition!==undefined))
        throw Error('文件交付选项无效。');
    let assetIds: string[] | undefined;
    if (r.assetIds !== undefined) {
        if (!Array.isArray(r.assetIds) || r.assetIds.length < 1 || r.assetIds.length > 64) throw Error('ZIP归档需要1–64份参考。');
        assetIds = r.assetIds.map(workId);
        if (assetIds[0] !== scope.assetId || new Set(assetIds).size !== assetIds.length) throw Error('ZIP参考顺序或成员无效，请重新选择。');
    }
    let composition:WorkHandoffRequest['composition'];if(r.composition!==undefined){const c=workRecord(r.composition,['direction','gap','scale']);if(!['vertical','horizontal'].includes(String(c.direction))||!Number.isInteger(c.gap)||Number(c.gap)<0||Number(c.gap)>256)throw Error('拼接参数无效');if(c.scale!==undefined&&!['original','uniform'].includes(String(c.scale)))throw Error('拼接缩放策略无效');composition={...(c.scale?{scale:c.scale as 'original'|'uniform'}:{}),direction:c.direction as 'vertical'|'horizontal',gap:Number(c.gap)}}
    if (r.reviewDigest !== undefined && (r.kind !== 'processed-image' || typeof r.reviewDigest !== 'string' || !/^[a-f0-9]{64}$/.test(r.reviewDigest)))
        throw Error('处理预览核对信息无效。')
    const ids=assetIds??[scope.assetId];
    const expectedSources=r.expectedSources===undefined?undefined:validateWorkSources(r.expectedSources,ids);
    if(expectedSources && (expectedSources.length!==ids.length || expectedSources.some((s,i)=>s.assetId!==ids[i])))
        throw Error('待核对版本与交付名单不一致。');
    let batch:BatchDelivery|undefined
    if (r.batch!==undefined) {
        const entry=workRecord(r.batch,['requestId','setRevision','position','ocr'])
        if (!expectedSources || r.action!=='prepare' || !['original','ocr-text','zip','pdf','stitch'].includes(r.kind) ||
            (r.kind==='ocr-text')!==(entry.ocr!==undefined)) throw Error('请按所选名单和版本核对交付。')
        const requestId=workId(entry.requestId),position=workRevision(entry.position)
        if (!/^batch:[a-f0-9-]{36}$/.test(requestId) || position>64 || (assetIds && position!==1))
            throw Error('批量交付的请求或顺序无效。')
        batch={requestId,position,setRevision:workRevision(entry.setRevision)}
        if (entry.ocr!==undefined) {
            const ocr=workRecord(entry.ocr,['evidenceId','revision'])
            batch.ocr={evidenceId:workId(ocr.evidenceId),revision:workRevision(ocr.revision)}
        }
    }
    const imageTransform = r.imageTransform === undefined ? undefined : validateWorkImageTransform(r.imageTransform)
    if (r.frameId !== undefined && imageTransform && !expectedSources) throw Error('请先核对参考帧所属素材的版本。')
    if (r.frameId !== undefined && imageTransform?.ocr) throw Error('参考帧不能使用其他画面的文字位置。')
    return { ...scope, ...(batch?{batch}:{}), ...(typeof r.reviewDigest === 'string' ? {reviewDigest: r.reviewDigest} : {}),...(expectedSources?{expectedSources}:{}),...(composition?{composition}:{}), kind: r.kind as WorkHandoffKind, action: r.action as WorkHandoffRequest['action'], ...(r.frameId !== undefined ? { frameId: workId(r.frameId) } : {}), ...(imageTransform ? {imageTransform} : {}), ...(assetIds ? { assetIds } : {}) };
}
function imageRect(r: Record<string,unknown>): WorkImageRect {
    const {x, y, width, height} = r
    if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
        || ![x,y,width,height].every(Number.isFinite) || x < 0 || y < 0 || x >= 1 || y >= 1
        || width <= 0 || height <= 0 || x + width > 1 + 1e-10 || y + height > 1 + 1e-10)
        throw Error('图像区域无效，请在画面范围内重新选择。')
    return {x, y, width, height}
}

export function validateWorkImageTransform(value: unknown): WorkImageTransform {
    const r = workRecord(value, ['format', 'quality', 'resize', 'stripMetadata','annotations','rotation','mirror','crop','ocr']);
    if (typeof r.format !== 'string' || !['png', 'jpeg', 'webp'].includes(r.format) || !Number.isInteger(r.quality) || Number(r.quality) < 1 || Number(r.quality) > 100 || typeof r.stripMetadata !== 'boolean')
        throw Error('图像处理选项无效。');
    let resize: WorkImageTransform['resize'];
    if (r.resize !== undefined) {
        const s = workRecord(r.resize, ['fit', 'width', 'height']);
        if (s.fit !== 'inside' || !Number.isInteger(s.width) || !Number.isInteger(s.height) || Number(s.width) < 1 || Number(s.height) < 1 || Number(s.width) > 4096 || Number(s.height) > 4096)
            throw Error('图像缩放尺寸无效，请使用1–4096像素的边界。');
        resize = { fit: 'inside', width: Number(s.width), height: Number(s.height) };
    }
    let annotations: WorkImageAnnotation[] | undefined
    if (r.annotations !== undefined) {
        if (!Array.isArray(r.annotations) || r.annotations.length > 100) throw Error('标注数量超过100项。')
        annotations = r.annotations.map(value => {
            const mark = workRecord(value,['kind','x','y','width','height','color'])
            if ((mark.kind !== 'redact' && mark.kind !== 'outline') || typeof mark.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(mark.color))
                throw Error('图像标注无效。')
            return {kind: mark.kind, ...imageRect(mark), color: mark.color}
        })
    }
    const hasMasks = annotations?.some(mark => mark.kind === 'redact')
    if (hasMasks && !r.stripMetadata) throw Error('遮挡副本必须删除元数据。')
    let ocr: WorkImageOcrSource | undefined
    if (r.ocr !== undefined) {
        if (!hasMasks) throw Error('请先核对要遮挡的文字区域。')
        const source = workRecord(r.ocr,['evidenceId','revision'])
        ocr = {evidenceId: workId(source.evidenceId), revision: workRevision(source.revision)}
    }
    const crop = r.crop === undefined ? undefined : imageRect(workRecord(r.crop,['x','y','width','height']))
    if (r.rotation !== undefined && ![0,90,180,270].includes(r.rotation as number)) throw Error('旋转角度无效。')
    if (r.mirror !== undefined && typeof r.mirror !== 'boolean') throw Error('镜像选项无效。')
    return {
        format: r.format as WorkImageTransform['format'], quality: Number(r.quality), stripMetadata: r.stripMetadata,
        ...(annotations ? {annotations} : {}), ...(resize ? {resize} : {}), ...(ocr ? {ocr} : {}),
        ...(crop ? {crop} : {}), ...(r.rotation !== undefined ? {rotation: r.rotation as WorkImageTransform['rotation']} : {}),
        ...(r.mirror !== undefined ? {mirror: r.mirror} : {})
    }
}
