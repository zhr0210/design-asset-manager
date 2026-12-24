import { isResourcePolicy, sameResourcePolicy, type AiResourcePolicy } from '../../shared/contracts/local-ai-resources.contract'
import os from "node:os";
import { systemVisualAiClock, type VisualAiClock } from "../visual-ai/visual-ai-clock";
import type { AiDeviceResourceSample, ModelResourceCost, InferenceKind, AdmissionWaitReason, ResidentPhase, LocalWorkStatus } from '../../shared/contracts/local-ai-resources.contract'
type Kind = "prepare" | "index" | "combined" | "tags-only" | "ocr" | "backup" | "retrieval" | "assistant";
type Permit = { release(): void };
export type AiWorkPriority = "foreground" | "background";
export type { AiResourcePolicy } from '../../shared/contracts/local-ai-resources.contract'
export interface ResidencyPermit extends Permit {
  beginObservation(): () => boolean;
  observe(bytes: number, peakBytes?: number): void;
  observeGpu(deviceId: string, bytes: number): void;
  setPhase(phase: ResidentPhase): void;
  markUnconfirmed(): void;
}
type Waiter = {
  kind: Kind;
  bytes: number;
  compute: number;
  priority: AiWorkPriority;
  queuedAt: number;
  signal: AbortSignal;
  resolve: (p: Permit) => void;
  reject: (e: Error) => void;
  abort: () => void;
};

export interface LocalAiResourceCapacity {
  requestSlots: number; tagsSlots: number; preparationSlots: number;
  maxLocalBytes: number; maxWaiters: number;
}
/** One Host-owned allocator ledger. Runtime owners retain actual release authority. */
export function createLocalAiResourceGovernor(deps: {
  capacity: LocalAiResourceCapacity; clock?: VisualAiClock;
  memory?: () => { free: number; total: number };
  activity?: () => "active" | "idle" | "unknown"; policy?: AiResourcePolicy;
  devices?: () => AiDeviceResourceSample[];
}) {
  const p = deps.capacity, clock = deps.clock ?? systemVisualAiClock;
  let material = 0, computation = 0, preparing = 0, requests = 0, tags = 0;
  let accepting = true, estimateFailed = false;
  const barriers = new Set<symbol>();
  const heldBarriers = new Map<symbol, ReturnType<typeof makeHold>>();
  const canAccept = () => accepting && !estimateFailed && barriers.size === 0;
  const queue: Waiter[] = [];
  let policy: AiResourcePolicy = deps.policy ?? {
    mode: "normal",
    reserveFraction: 0.1,
  };
  const residents = new Map<
    string,
    {
      bytes: number;
      observed: number;
      peakBytes: number;
      phase: ResidentPhase;
      sampledAt: number | null;
      unconfirmed: boolean;
      gpuBytes: Record<string, number>;
      gpuObserved: Record<string, { bytes: number; sampledAt: number }>;
    }
  >();
  const memory =
    deps.memory ?? (() => ({ free: os.freemem(), total: os.totalmem() }));
  let foregroundBurst = 0,
    pressure = false,
    recoverySince: number | null = null;
  let interactionBusy = false,
    idleSince: number | null = null,
    activity: "active" | "idle" | "unknown" = "unknown";
  const sampleActivity = () => {
    try {
      activity = deps.activity?.() ?? "unknown";
    } catch {
      activity = "unknown";
    }
    if (activity === "active") {
      interactionBusy = true;
      idleSince = null;
    } else if (activity === "idle" && interactionBusy) {
      if (idleSince === null || clock.now() < idleSince) idleSince = clock.now();
      if (clock.now() - idleSince >= 10000) {
        interactionBusy = false;
        idleSince = null;
      }
    }
    return {
      activity,
      interactionBusy,
      computeThreads:
        policy.mode === "quiet"
          ? 2
          : policy.mode === "normal"
            ? interactionBusy
              ? 2
              : 4
            : interactionBusy
              ? 4
              : 8,
    };
  };
  let lastMemoryValid = false, deviceSuspended = false, observationGeneration = 0;
  const sample = () => {
    sampleActivity();
    let m: { free: number; total: number }
    try { m = memory() } catch { m = { free: 0, total: 0 } }
    const valid =
        !deviceSuspended && Number.isSafeInteger(m.free) &&
        Number.isSafeInteger(m.total) &&
        m.free >= 0 &&
        m.total > 0 &&
        m.free <= m.total;
    lastMemoryValid = valid;
    const reserve = valid
      ? Math.max(512 * 1048576, Math.ceil(m.total * policy.reserveFraction))
      : Infinity;
    // Converge immediately, then require ten seconds of headroom before restoring concurrency.
    if (!valid || m.free < reserve + 512 * 1048576) {
      pressure = true;
      recoverySince = null;
    } else if (pressure) {
      if (m.free < reserve + 2 * 1024 ** 3) recoverySince = null;
      else {
        if (recoverySince === null || clock.now() < recoverySince) recoverySince = clock.now();
        if (clock.now() - recoverySince >= 10000) {
          pressure = false;
          recoverySince = null;
        }
      }
    }
    return { ...m, valid, reserve };
  };
  const residentBytes = () =>
    [...residents.values()].reduce((sum, r) => sum + r.bytes, 0);
  const sampleDevices = () => {
    let values: AiDeviceResourceSample[]
    try { values = deps.devices?.() ?? [] } catch { return [] }
    if (!Array.isArray(values) || values.length > 16) return []
    const unique = new Set<string>()
    return values.filter(device => {
      if (!device || typeof device.id !== 'string' || unique.has(device.id)) return false
      unique.add(device.id); return true
    }).map(device => {
      const valid = Number.isSafeInteger(device.totalBytes) && device.totalBytes! > 0 &&
        Number.isSafeInteger(device.freeBytes) && device.freeBytes! >= 0 && device.freeBytes! <= device.totalBytes!
      const age = device.sampledAt === null ? Infinity : clock.now() - device.sampledAt
      const state = deviceSuspended || !valid || !Number.isFinite(age) || age < 0 ||
        (device.topology !== 'dedicated' && device.topology !== 'shared') ? 'unknown'
        : device.state === 'stale' ? 'stale'
        : device.state !== 'known' ? 'unknown' : age >= 5000 ? 'stale' : 'known'
      return { ...device, state: state as AiDeviceResourceSample['state'] }
    })
  }
  const freshObservation=(at:number|null)=>{
    if(at===null)return false
    const age=clock.now()-at
    return age>=0&&age<5000
  }
  const gpuPoolFits = (cost: Record<string, number>) => {
    const devices = sampleDevices()
    if (!cost || typeof cost !== 'object' || Array.isArray(cost) || Object.keys(cost).length > 16) return false
    for (const [id, bytes] of Object.entries(cost)) {
      if (!Number.isSafeInteger(bytes) || bytes < 0) return false
      if (!bytes) continue
      const device = devices.find(device => device.id === id)
      // Shared memory is already in the RAM pool. Unknown topology/VRAM never grants a GPU plan.
      if (!device || device.state !== 'known' || device.topology !== 'dedicated') return false
      const reserve = Math.max(512 * 1024 ** 2, Math.ceil(device.totalBytes! * policy.reserveFraction))
      const unobserved = [...residents.values()].reduce((sum, r) => {
        const sample = r.gpuObserved[id], observed = sample && freshObservation(sample.sampledAt) ? sample.bytes : 0
        return sum + Math.max(0, (r.gpuBytes[id] ?? 0) - observed)
      }, 0)
      if (device.freeBytes! < reserve + unobserved + bytes) return false
    }
    return true
  }
  /** Listing and text search take at most a few dozen megabytes and must keep working on a busy
   * computer, so index work leaves this much free instead of the reserve meant for models. */
  const indexFloor = 256 * 1024 ** 2;
  const indexSlots = 2;
  let indexing = 0;
  const poolFits = (bytes: number, afterReleasingOwner?: string, index = false) => {
    const m = sample(),
      replacement = afterReleasingOwner ? residents.get(afterReleasingOwner) : undefined;
    // A selection forecast only: it never frees a permit. Actual acquisitions use
    // the ordinary pool after the owned process has confirmed its exit.
    if (afterReleasingOwner && (!replacement || replacement.unconfirmed ||
      !freshObservation(replacement.sampledAt))) return false;
    const held = residentBytes() + material + computation - (replacement?.bytes ?? 0);
    if (!m.valid) return index && !deviceSuspended;
    const reserve = index ? indexFloor : m.reserve;
    const unobserved =
      material +
      computation +
      [...residents.entries()].reduce(
        (sum, [owner, r]) =>
          sum +
          (owner === afterReleasingOwner ? 0 : Math.max(
            0,
            r.bytes -
              (freshObservation(r.sampledAt)
                ? r.observed
                : 0),
          )),
        0,
      );
    return (
      held + bytes <= m.total - reserve &&
      m.free + (replacement?.observed ?? 0) >= reserve + unobserved + bytes
    );
  };
  const inference = (kind: Kind, compute: number): InferenceKind | null => {
    if (kind === 'assistant') return 'vision'
    if (kind === 'ocr' || kind === 'retrieval') return kind
    return compute > 0 && (kind === 'combined' || kind === 'tags-only') ? 'vision' : null
  }
  const exitUnconfirmed = () => [...residents.values()].some(r => r.unconfirmed)
  const peakWaitMs = { foreground: 0, background: 0 }
  const recentReleases: LocalWorkStatus['recentReleases'] = []
  let active: InferenceKind | null = null
  let ocrRequests = 0
  const waitReason = (kind: Kind, bytes: number, compute = 0, priority: AiWorkPriority = 'foreground'): AdmissionWaitReason | null => {
    const heavy = inference(kind, compute)
    if (heavy && exitUnconfirmed()) return 'exit-unconfirmed'
    if (heavy && active && (heavy !== 'ocr' || priority === 'background' || active === 'ocr')) return 'inference'
    if (heavy && priority === 'background' && ocrRequests) return 'inference'
    if (!poolFits(bytes + compute, undefined, kind === 'index')) return lastMemoryValid ? 'memory' : 'memory-unknown'
    if (heavy && priority === 'background' && pressure) return 'pressure'
    if (material + bytes > p.maxLocalBytes) return 'capacity'
    if (kind === 'prepare') return preparing < p.preparationSlots ? null : 'capacity'
    // The assistant looks things up while its own answer holds a request slot, so listing and search never wait for one.
    if (kind === 'index') return indexing < indexSlots ? null : 'capacity'
    if (requests >= (pressure || interactionBusy || policy.mode === 'quiet' ? 1 : p.requestSlots) ||
        kind === 'tags-only' && tags >= p.tagsSlots) return 'capacity'
    return null
  }
  const fits = (kind: Kind, bytes: number, compute = 0, priority?: AiWorkPriority) =>
    waitReason(kind, bytes, compute, priority) === null
  let cancelResourcePoll: (() => void) | undefined;
  const grant = (
    kind: Kind,
    bytes: number,
    compute = 0,
    priority: AiWorkPriority = "foreground",
  ): Permit => {
    material += bytes;
    computation += compute;
    const workload = inference(kind, compute)
    if (workload === 'ocr') ocrRequests++
    const ownsSlot = workload && (workload !== 'ocr' || priority === 'background')
    if (ownsSlot) active = workload
    if (kind === "prepare") preparing++;
    else if (kind === "index") indexing++;
    else {
      requests++;
      if (kind === "tags-only") tags++;
    }
    foregroundBurst =
      priority === "background" ? 0 : Math.min(3, foregroundBurst + 1);
    let released = false;
    return {
      release() {
        if (released) return;
        released = true;
        material -= bytes;
        computation -= compute;
        if (workload === 'ocr') ocrRequests--
        if (ownsSlot) active = null
        if (kind === "prepare") preparing--;
        else if (kind === "index") indexing--;
        else {
          requests--;
          if (kind === "tags-only") tags--;
        }
        pump();
      },
    };
  };
  const pump = () => {
    cancelResourcePoll?.();
    cancelResourcePoll = undefined;
    while (canAccept()) {
      const eligible = queue.filter((w) => fits(w.kind, w.bytes, w.compute, w.priority)),
        preferred = foregroundBurst >= 3 ? "background" : "foreground";
      const w = eligible.find((w) => w.priority === preferred) ?? eligible[0];
      if (!w) break;
      queue.splice(queue.indexOf(w), 1);
      w.signal.removeEventListener("abort", w.abort);
      peakWaitMs[w.priority] = Math.max(peakWaitMs[w.priority], clock.now() - w.queuedAt);
      w.resolve(grant(w.kind, w.bytes, w.compute, w.priority));
    }
    if (queue.length) cancelResourcePoll = clock.scheduleTimeout(pump, 1000);
  };
  const acquire = (
    kind: Kind,
    bytes: number,
    signal: AbortSignal,
    compute = 0,
    priority: AiWorkPriority = "foreground",
  ): Promise<Permit> => {
    if (signal.aborted)
      return Promise.reject(Error("VISUAL_ADMISSION_CANCELLED"));
    if (!canAccept())
      return Promise.reject(Error("VISUAL_ADMISSION_SUSPENDED"));
    if (!queue.length && fits(kind, bytes, compute, priority))
      return Promise.resolve(grant(kind, bytes, compute, priority));
    if (queue.length >= p.maxWaiters)
      return Promise.reject(Error("VISUAL_ADMISSION_BUSY"));
    return new Promise((resolve, reject) => {
      const w: Waiter = {
        kind,
        bytes,
        compute,
        priority,
        queuedAt: clock.now(),
        signal,
        resolve,
        reject,
        abort: () => {
          const i = queue.indexOf(w);
          if (i >= 0) queue.splice(i, 1);
          reject(Error("VISUAL_ADMISSION_CANCELLED"));
          pump();
        },
      };
      queue.push(w);
      signal.addEventListener("abort", w.abort, { once: true });
      pump();
    });
  };

  const rejectWaiters = () => {
    cancelResourcePoll?.();
    cancelResourcePoll = undefined;
    for (const w of queue.splice(0)) {
      w.signal.removeEventListener("abort", w.abort);
      w.reject(Error("VISUAL_ADMISSION_SUSPENDED"));
    }
  };
  function makeHold() {
    const token = Symbol("visual-admission-barrier");
    barriers.add(token);
    rejectWaiters();
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      barriers.delete(token);
      heldBarriers.delete(token);
      pump();
    };
    const hold = Object.assign(release, {
      inspect: () => ({ materialBytes: material }),
      reserveBackup(bytes: number, signal: AbortSignal): Permit {
        if (signal.aborted) throw Error("BACKUP_MEMORY_CANCELLED");
        if (
          !held ||
          !barriers.has(token) ||
          barriers.size !== 1 ||
          !accepting ||
          estimateFailed
        )
          throw Error("BACKUP_MEMORY_SUSPENDED");
        if (
          !Number.isSafeInteger(bytes) ||
          bytes < 1 ||
          bytes > p.maxLocalBytes
        )
          throw Error("BACKUP_MEMORY_BUDGET");
        if (requests !== 0 || preparing !== 0 || !fits("backup", bytes))
          throw Error("BACKUP_MEMORY_BUSY");
        return grant("backup", bytes);
      },
    });
    heldBarriers.set(token, hold);
    return hold;
  }

  return {
    resourceSampled: pump,
    invalidateDeviceObservations(suspended = false){
      observationGeneration++
      deviceSuspended = suspended
      pressure=true
      recoverySince=null
      idleSince=null
      for(const r of residents.values()){
        r.sampledAt=null
        r.gpuObserved={}
      }
      pump()
    },
    configureResources(next: AiResourcePolicy, change?: {
      expected: AiResourcePolicy
      persist(value: AiResourcePolicy): void
    }) {
      if (!isResourcePolicy(next)) throw Error('AI_RESOURCE_POLICY_INVALID')
      if (change) {
        if (!isResourcePolicy(change.expected)) throw Error('AI_RESOURCE_POLICY_INVALID')
        if (!sameResourcePolicy(change.expected, policy)) throw Error('AI_RESOURCE_POLICY_CHANGED')
        change.persist(next)
      }
      policy = { ...next };
      pump();
    },
    resourceStatus() {
      const m = sample();
      const devices = sampleDevices(), usedDevices = new Set([...residents.values()].flatMap(r=>Object.keys(r.gpuBytes)))
      const gpuPressure = devices.filter(device=>usedDevices.has(device.id) && device.state==='known' &&
        device.topology==='dedicated' && device.freeBytes! < Math.max(512*1024**2,Math.ceil(device.totalBytes!*policy.reserveFraction))+128*1024**2).map(device=>device.id)
      return {
        policy: { ...policy },
        ...sampleActivity(),
        sample: {
          kind: m.valid ? ("known" as const) : ("unknown" as const),
          sampledAt: clock.now(),
          freeRamBytes: m.valid ? m.free : 0,
          totalRamBytes: m.valid ? m.total : 0,
        },
        pressure,
        concurrency:
          pressure || interactionBusy || policy.mode === "quiet"
            ? 1
            : p.requestSlots,
        fairness: {
          foregroundBurstLimit: 3,
          backgroundWaiting: queue.filter((w) => w.priority === "background")
            .length,
        },
        materialBytes: material,
        computeBytes: computation,
        residentBytes: residentBytes(),
        residents: [...residents].map(([owner, r]) => ({ owner, ...r })),
        devices, gpuPressure,
        waiting: queue.length,
        work: {
          active: active ?? (ocrRequests ? 'ocr' : null),
          ocrRequests,
          peakWaitMs: { ...peakWaitMs },
          queue: queue.map(w => ({
            kind: inference(w.kind, w.compute) ?? 'local',
            priority: w.priority,
            waitMs: Math.max(0, clock.now() - w.queuedAt),
            reason: waitReason(w.kind, w.bytes, w.compute, w.priority) ?? 'capacity',
          })),
          recentReleases: recentReleases.map(value => ({ ...value })),
        } satisfies LocalWorkStatus,
        requests,
        reason: exitUnconfirmed() ? '有本机进程尚未确认退出，继续保留预算并暂停新推理。'
          : !m.valid ? '暂时无法读取内存余量，等待有效采样。'
          : poolFits(0) ? null : '等待其他应用释放内存，或提高 DAM 预算。',
      };
    },

    reserveResident(
      owner: string,
      bytes: number,
      signal: AbortSignal,
      gpuBytes: Record<string, number> = {},
    ): ResidencyPermit {
      signal.throwIfAborted();
      if (!canAccept()) throw Error("VISUAL_ADMISSION_SUSPENDED");
      if (
        !owner ||
        residents.has(owner) ||
        !Number.isSafeInteger(bytes) ||
        bytes < 1
      )
        throw Error("AI_RESIDENCY_INVALID");
      if (exitUnconfirmed() || !poolFits(bytes) || !gpuPoolFits(gpuBytes)) throw Error("AI_MEMORY_WAIT");
      const heldAt = clock.now();
      const r = {
        bytes,
        phase: 'loading' as ResidentPhase,
        observed: 0,
        peakBytes: 0,
        sampledAt: null as number | null,
        unconfirmed: false,
        gpuBytes: { ...gpuBytes },
        gpuObserved: {} as Record<string, { bytes: number; sampledAt: number }>,
      };
      residents.set(owner, r);
      let released = false;
      return {
        beginObservation() {
          const generation = observationGeneration, started = clock.now()
          return () => !released && !deviceSuspended && generation === observationGeneration && freshObservation(started)
        },
        observe(value, peak = value) {
          if (
            released ||
            !Number.isSafeInteger(value) ||
            value < 0 ||
            !Number.isSafeInteger(peak) ||
            peak < value
          )
            throw Error("AI_RESOURCE_OBSERVATION_INVALID");
          r.observed = value;
          r.peakBytes = Math.max(r.peakBytes, peak);
          r.sampledAt = clock.now();
          if (peak > bytes) {
            r.unconfirmed = true;
            throw Error("AI_RESOURCE_ESTIMATE_EXCEEDED");
          }
        },
        release() {
          if (released) return;
          released = true;
          residents.delete(owner);
          if (owner === 'retrieval-runtime' || owner === 'assistant' || owner.startsWith('managed-vision:')) {
            const releasedAt = clock.now()
            recentReleases.unshift({ kind: owner === 'retrieval-runtime' ? 'retrieval' : 'vision',
              peakBytes: r.peakBytes, heldMs: Math.max(0, releasedAt - heldAt), releasedAt })
            if (recentReleases.length > 8) recentReleases.pop()
          }
          pump();
        },
        observeGpu(deviceId, value) {
          if (released || !Object.hasOwn(r.gpuBytes, deviceId) || !Number.isSafeInteger(value) || value < 0)
            throw Error('AI_RESOURCE_OBSERVATION_INVALID')
          r.gpuObserved[deviceId] = { bytes: value, sampledAt: clock.now() }
          if (value > r.gpuBytes[deviceId]) { r.unconfirmed = true; throw Error('AI_RESOURCE_ESTIMATE_EXCEEDED') }
        },
        setPhase(phase) { if (!released && r.phase !== 'releasing') r.phase = phase },
        markUnconfirmed() { if (!released) r.unconfirmed = true },
      };
    },

    hold: makeHold,
    /** Main-private resource scope. The Host still validates its business lease.
     * Borrowing the sole controller barrier cannot release it; a second barrier,
     * suspension, unsafe estimate or UNKNOWN occupancy still refuses admission. */
    backupHold() {
      if (barriers.size === 0) return makeHold();
      if (barriers.size !== 1) throw Error("BACKUP_MEMORY_SUSPENDED");
      const existing = heldBarriers.values().next().value!;
      return Object.assign(() => {}, {
        inspect: existing.inspect,
        reserveBackup: existing.reserveBackup,
      });
    },
    suspend() {
      accepting = false;
      rejectWaiters();
    },
    resume() {
      if (!estimateFailed) {
        accepting = true;
        pump();
      }
    },
    invalidate() {
      accepting = false;
      rejectWaiters();
    },

    canAccept, exitUnconfirmed, poolFits, gpuPoolFits, fits, acquire,
    canExecuteVision() {
      sample();
      return !active && !exitUnconfirmed() && preparing < p.preparationSlots && tags < p.tagsSlots &&
        requests < (pressure || interactionBusy || policy.mode === "quiet" ? 1 : p.requestSlots);
    },
    /** Material already covered by a preparation permit transfers into a held view. */
    retainPreparedMaterial(bytes: number): Permit {
      if (!Number.isSafeInteger(bytes) || bytes < 1 || material + bytes > p.maxLocalBytes)
        throw Error("VISUAL_FROZEN_BUDGET");
      material += bytes;
      let released = false;
      return { release() { if (released) return; released = true; material -= bytes; pump(); } };
    },
    invalidateEstimate() { estimateFailed = true; rejectWaiters(); },
    inspect() { return { materialBytes: material, preparing, requests, tags,
      waiting: queue.length, accepting: canAccept() }; },
  };
}
export type LocalAiResourceGovernor = ReturnType<typeof createLocalAiResourceGovernor>;
