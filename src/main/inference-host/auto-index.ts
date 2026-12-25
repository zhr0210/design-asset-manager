import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import type { HostEmbeddingRuntime } from '../retrieval-workspace/host-embedding-runtime'

/** Keeps the open library searchable by meaning while the owner's host is online. It needs no upkeep from the owner, including the move away from a retired model. */
export function createAutoIndex(d: {
  host: Pick<ActiveLibraryHost, 'inspect' | 'readRetrievalCoverage' | 'startRetrievalGeneration' | 'switchRetrievalSpace' | 'resumeRetrievalGeneration' | 'refreshRetrievalWords'>
  encoder: Pick<HostEmbeddingRuntime, 'qualification' | 'qualify' | 'readiness'>
  intervalMs?: number
  now?: () => number
}) {
  let running: Promise<void> | undefined, stopped = false, failed = '', waits = 0, notBefore = 0
  const now = d.now ?? Date.now
  async function step() {
    if (!d.encoder.readiness().ready) return
    await d.encoder.qualify()
    const space = d.encoder.qualification()?.spaceId, library = d.host.inspect()
    if (stopped || !space || library.state !== 'ready' || !library.identity || !library.generation) return
    const coverage = await d.host.readRetrievalCoverage()
    if (!coverage || coverage.selectedSpaceId !== space ||
        ['building', 'recovering'].includes(coverage.state)) return
    const scope = { libraryIdentity: library.identity, generation: library.generation }
    const last = coverage.jobs.find(job => job.spaceId === space)
    if (last?.state === 'paused' || last?.state === 'interrupted') {
      await d.host.resumeRetrievalGeneration(scope, last.id)
      return
    }
    const review = coverage.spaces?.find(row => row.spaceId === space), indexed = review?.indexed ?? 0
    // Items that could not be read are tried again only when the library changes.
    const situation = JSON.stringify([library.identity, coverage.total, indexed])
    const unreadable = last?.state === 'failed' && failed === situation && last.error === 'RETRIEVAL_ITEMS_FAILED'
    if (coverage.spaceId && coverage.spaceId !== space && review?.readyToSwitch) {
      await d.host.switchRetrievalSpace(scope, space, review.reviewId)
      return
    }
    // With the earlier model gone, finishing a job on the host puts its pictures in use.
    const stranded = coverage.spaceId && coverage.spaceId !== space && failed !== situation &&
      !coverage.spaces?.find(row => row.spaceId === coverage.spaceId)?.runnerAvailable
    if (!stranded && (indexed >= coverage.total || unreadable)) {
      if (indexed >= coverage.total) waits = 0
      while (!stopped && await d.host.refreshRetrievalWords(scope));
      return
    }
    if (last?.state === 'failed' && failed === situation) {
      // The host was busy or away, which says nothing about the pictures: continue later, waiting longer each time.
      if (now() < notBefore) return
      notBefore = now() + Math.min(300_000, 15_000 * 2 ** waits++)
      await d.host.resumeRetrievalGeneration(scope, last.id)
      return
    }
    failed = situation
    waits = 0
    notBefore = now() + 15_000
    await d.host.startRetrievalGeneration({ ...scope, selection: 'whole-library' })
  }
  function check() {
    return running ??= (stopped ? Promise.resolve() : step()).catch(() => {}).finally(() => { running = undefined })
  }
  const timer = setInterval(() => void check(), d.intervalMs ?? 10000)
  timer.unref?.()
  return {
    check,
    async close() {
      stopped = true
      clearInterval(timer)
      await running
    },
  }
}
