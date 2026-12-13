import assert from 'node:assert/strict'
import { WorkspaceConnectionError } from '../src/shared/client/workspace-connection-error'
import type { Asset } from '../src/renderer/stores/asset.store'

// Install synthetic window.damClient BEFORE importing useAssetStore.
let initialAutoLoadSettled!: () => void
const initialAutoLoadPromise = new Promise<void>((resolve) => {
  initialAutoLoadSettled = resolve
})

let isInitialImport = true
let listAssetsCallCount = 0
let tagListCallCount = 0
let assetTagListCallCount = 0

let mockListAssets: (params?: unknown) => Promise<unknown> = async () => {
  listAssetsCallCount += 1
  if (isInitialImport) {
    isInitialImport = false
    queueMicrotask(() => {
      queueMicrotask(() => initialAutoLoadSettled())
    })
  }
  return []
}
let mockTagList: () => Promise<unknown> = async () => {
  tagListCallCount += 1
  return { success: true, tags: [] }
}
let mockAssetTagListByAsset: (assetId: string) => Promise<unknown> = async () => {
  assetTagListCallCount += 1
  return { success: true, relations: [] }
}
let mockAssetTagBatchAdd: (assetIds: string[], tagIds: string[], options?: unknown) => Promise<unknown> = async () => ({
  success: true
})
let mockAssetTagBatchRemove: (assetIds: string[], tagIds: string[]) => Promise<unknown> = async () => ({
  success: true
})

const mockApi = {
  listAssets: (params?: unknown) => mockListAssets(params),
  tagList: () => mockTagList(),
  assetTagListByAsset: (assetId: string) => mockAssetTagListByAsset(assetId),
  assetTagBatchAdd: (assetIds: string[], tagIds: string[], options?: unknown) =>
    mockAssetTagBatchAdd(assetIds, tagIds, options),
  assetTagBatchRemove: (assetIds: string[], tagIds: string[]) =>
    mockAssetTagBatchRemove(assetIds, tagIds),
  onAiTaskSynced: () => () => {}
}

;(globalThis as unknown as { window: { damClient: typeof mockApi } }).window = {
  damClient: mockApi
}

const { useAssetStore } = await import('../src/renderer/stores/asset.store')
await initialAutoLoadPromise

function createSyntheticAsset(id: string, overrides: Partial<Asset> = {}): Asset {
  return {
    id,
    revision: 'rev:1',
    title: `Title ${id}`,
    fileName: `${id}.png`,
    filePath: `/synthetic/${id}.png`,
    thumbnailPath: `/media/active/${id}.svg`,
    fileUrl: `/media/active/${id}.svg`,
    sourceSiteId: 'synthetic',
    sourceSiteName: 'Synthetic',
    sourcePageUrl: '',
    originalUrl: '',
    width: 640,
    height: 400,
    fileSize: 1024,
    fileType: 'PNG',
    dominantColor: '#336699',
    aiTagStatus: 'not_started',
    aiTaggedAt: '',
    aiPromptStatus: 'not_started',
    aiPrompt: '',
    aiCaption: '',
    aiAnalysisStatus: 'not_started',
    aiAnalysisJson: '',
    lastTagUpdatedAt: '',
    tags: [],
    createdAt: '2026-09-08T00:00:00.000Z',
    ...overrides
  }
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function resetFixtureState(initial: Partial<ReturnType<typeof useAssetStore.getState>> = {}) {
  listAssetsCallCount = 0
  tagListCallCount = 0
  assetTagListCallCount = 0
  mockListAssets = async () => {
    listAssetsCallCount += 1
    return []
  }
  mockTagList = async () => {
    tagListCallCount += 1
    return { success: true, tags: [] }
  }
  mockAssetTagListByAsset = async () => {
    assetTagListCallCount += 1
    return { success: true, relations: [] }
  }
  mockAssetTagBatchAdd = async () => ({ success: true })
  mockAssetTagBatchRemove = async () => ({ success: true })

  useAssetStore.setState({
    assets: [],
    tags: [],
    tagLoadError: null,
    selectedAsset: null,
    activeTagSearchQueries: [],
    bulkSelectedAssetIds: [],
    assetRelations: {},
    searchQuery: '',
    filterSite: '',
    filterTag: '',
    includePending: false,
    assetLoadStatus: 'ready',
    assetLoadError: null,
    hasLoadedAssets: true,
    ...initial
  })
}

const failures: Array<{ name: string; error: unknown }> = []

async function testCase(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    console.log(`PASS: ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.error(`FAIL: ${name}\n  ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log('--- Starting bulk-action-store TDD regression tests (#57) ---')

await testCase('1. batchAddTagsToAssets rejects on { success: false } and preserves bulk selection', async () => {
  const a1 = createSyntheticAsset('poster-1')
  const a2 = createSyntheticAsset('poster-2')
  resetFixtureState({
    assets: [a1, a2],
    selectedAsset: a1,
    bulkSelectedAssetIds: ['poster-2', 'poster-1']
  })

  mockAssetTagBatchAdd = async () => ({ success: false, error: 'DATABASE_BUSY' })

  await assert.rejects(
    () =>
      useAssetStore
        .getState()
        .batchAddTagsToAssets(['poster-2', 'poster-1'], ['tag-poster'], { source: 'manual', status: 'confirmed' }),
    'batchAddTagsToAssets must reject when Host returns { success: false }'
  )

  assert.deepEqual(
    useAssetStore.getState().bulkSelectedAssetIds,
    ['poster-2', 'poster-1'],
    'bulkSelectedAssetIds must stay intact after failed batch add'
  )
})

await testCase('2. batchRemoveTagsFromAssets rejects on { success: false } and preserves bulk selection', async () => {
  const a1 = createSyntheticAsset('poster-1', { tags: ['海报'] })
  const a2 = createSyntheticAsset('poster-2', { tags: ['海报'] })
  resetFixtureState({
    assets: [a1, a2],
    selectedAsset: a1,
    bulkSelectedAssetIds: ['poster-2', 'poster-1']
  })

  mockAssetTagBatchRemove = async () => ({ success: false, error: 'TAG_REMOVE_FAILED' })

  await assert.rejects(
    () => useAssetStore.getState().batchRemoveTagsFromAssets(['poster-2', 'poster-1'], ['tag-poster']),
    'batchRemoveTagsFromAssets must reject when Host returns { success: false }'
  )

  assert.deepEqual(
    useAssetStore.getState().bulkSelectedAssetIds,
    ['poster-2', 'poster-1'],
    'bulkSelectedAssetIds must stay intact after failed batch remove'
  )
})

await testCase(
  '3. batchAdd/batchRemove reject on malformed/unknown receipt and preserve WorkspaceConnectionError',
  async () => {
    const a1 = createSyntheticAsset('poster-1')
    const a2 = createSyntheticAsset('poster-2')
    resetFixtureState({
      assets: [a1, a2],
      bulkSelectedAssetIds: ['poster-1', 'poster-2']
    })

    // Malformed / missing-success receipt must not be treated as success.
    mockAssetTagBatchAdd = async () => ({})
    await assert.rejects(
      () => useAssetStore.getState().batchAddTagsToAssets(['poster-1', 'poster-2'], ['tag-poster']),
      'batchAddTagsToAssets must reject when receipt does not confirm success: true'
    )
    assert.deepEqual(useAssetStore.getState().bulkSelectedAssetIds, ['poster-1', 'poster-2'])

    mockAssetTagBatchRemove = async () => undefined
    await assert.rejects(
      () => useAssetStore.getState().batchRemoveTagsFromAssets(['poster-1', 'poster-2'], ['tag-poster']),
      'batchRemoveTagsFromAssets must reject when receipt is undefined'
    )
    assert.deepEqual(useAssetStore.getState().bulkSelectedAssetIds, ['poster-1', 'poster-2'])

    // Transport unknown-receipt error (WorkspaceConnectionError) must propagate with preserveDrafts intact.
    const unknownReceipt = new WorkspaceConnectionError('未收到完整回执。请检查保存结果，勿重复提交。')
    mockAssetTagBatchAdd = async () => {
      throw unknownReceipt
    }
    await assert.rejects(
      () => useAssetStore.getState().batchAddTagsToAssets(['poster-1', 'poster-2'], ['tag-poster']),
      (err: unknown) => err instanceof WorkspaceConnectionError && err.preserveDrafts === true
    )
    assert.deepEqual(useAssetStore.getState().bulkSelectedAssetIds, ['poster-1', 'poster-2'])
  }
)

await testCase(
  '4. Library switch mid-flight rejects stale batch add/remove without clearing new library selection or triggering stale refreshes',
  async () => {
    // 4a. batchAddTagsToAssets across library switch
    const a1 = createSyntheticAsset('libA-1')
    const b1 = createSyntheticAsset('libB-1')
    const b2 = createSyntheticAsset('libB-2')
    resetFixtureState({
      assets: [a1],
      bulkSelectedAssetIds: ['libA-1']
    })

    const deferredAdd = createDeferred<unknown>()
    mockAssetTagBatchAdd = async () => deferredAdd.promise

    const staleAdd = useAssetStore.getState().batchAddTagsToAssets(['libA-1'], ['tag-a'])

    // Simulate switching to Library B and selecting Library B assets while Library A write is in-flight.
    useAssetStore.getState().resetForLibraryTransition()
    useAssetStore.setState({
      assets: [b1, b2],
      bulkSelectedAssetIds: ['libB-1', 'libB-2'],
      assetLoadStatus: 'ready',
      hasLoadedAssets: true
    })

    const listsBefore = listAssetsCallCount
    const tagsBefore = tagListCallCount
    const relsBefore = assetTagListCallCount

    deferredAdd.resolve({ success: true })

    await assert.rejects(
      () => staleAdd,
      'Stale batchAddTagsToAssets settled after library switch must reject so caller does not run post-success clearBulkSelectedAssetIds'
    )
    assert.deepEqual(
      useAssetStore.getState().bulkSelectedAssetIds,
      ['libB-1', 'libB-2'],
      'New library selection must remain untouched after stale batch add settles'
    )
    assert.equal(listAssetsCallCount, listsBefore, 'Stale batch add must not refresh new library assets')
    assert.equal(tagListCallCount, tagsBefore, 'Stale batch add must not refresh new library tags')
    assert.equal(assetTagListCallCount, relsBefore, 'Stale batch add must not refresh old asset tag relations')

    // 4b. batchRemoveTagsFromAssets across library switch
    resetFixtureState({
      assets: [a1],
      bulkSelectedAssetIds: ['libA-1']
    })
    const deferredRemove = createDeferred<unknown>()
    mockAssetTagBatchRemove = async () => deferredRemove.promise

    const staleRemove = useAssetStore.getState().batchRemoveTagsFromAssets(['libA-1'], ['tag-a'])

    useAssetStore.getState().resetForLibraryTransition()
    useAssetStore.setState({
      assets: [b1, b2],
      bulkSelectedAssetIds: ['libB-2', 'libB-1'],
      assetLoadStatus: 'ready',
      hasLoadedAssets: true
    })

    const listsBeforeRemove = listAssetsCallCount
    const tagsBeforeRemove = tagListCallCount
    const relsBeforeRemove = assetTagListCallCount

    deferredRemove.resolve({ success: true })

    await assert.rejects(
      () => staleRemove,
      'Stale batchRemoveTagsFromAssets settled after library switch must reject so caller does not run post-success clearBulkSelectedAssetIds'
    )
    assert.deepEqual(
      useAssetStore.getState().bulkSelectedAssetIds,
      ['libB-2', 'libB-1'],
      'New library selection must remain untouched after stale batch remove settles'
    )
    assert.equal(listAssetsCallCount, listsBeforeRemove)
    assert.equal(tagListCallCount, tagsBeforeRemove)
    assert.equal(assetTagListCallCount, relsBeforeRemove)
  }
)

await testCase('5. Happy path: confirmed { success: true } resolves and refreshes assets/tags in same library', async () => {
  const a1 = createSyntheticAsset('poster-1')
  resetFixtureState({
    assets: [a1],
    selectedAsset: a1,
    bulkSelectedAssetIds: ['poster-1']
  })
  mockListAssets = async () => {
    listAssetsCallCount += 1
    return [
      {
        id: 'poster-1',
        title: 'Title poster-1',
        file_name: 'poster-1.png',
        file_path: '/synthetic/poster-1.png',
        thumbnail_path: '/media/active/poster-1.svg',
        source_site_id: 'synthetic',
        source_site_name: 'Synthetic',
        width: 640,
        height: 400,
        file_size: 1024,
        file_type: 'PNG',
        tags: ['海报'],
        created_at: '2026-09-08T00:00:00.000Z'
      }
    ]
  }
  mockAssetTagBatchAdd = async () => ({ success: true })

  await useAssetStore.getState().batchAddTagsToAssets(['poster-1'], ['tag-poster'])
  assert.equal(listAssetsCallCount, 1)
  assert.equal(tagListCallCount, 1)
  assert.equal(assetTagListCallCount, 1)
})

if (failures.length > 0) {
  console.error(`\n--- bulk-action-store TDD summary: ${failures.length} FAILED ---`)
  process.exit(1)
}

console.log('\n--- All bulk-action-store TDD regression tests PASSED ---')
