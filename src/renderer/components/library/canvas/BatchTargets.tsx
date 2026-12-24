import React, { useLayoutEffect, useRef, useState } from 'react'
import { useAssetStore, type Asset } from '../../../stores/asset.store'
import { useLibraryViewStore } from '../../../stores/library-view.store'
import { requireWorkspaceClient } from '../../../workspace-client'
import type { OrganizationScope } from '../../../../shared/contracts/library-organization.contract'

export interface BatchContext {
  scope: string
  library: OrganizationScope
  assets: ReadonlyMap<string, Asset>
  shown: ReadonlySet<string>
}

export function useBatchTargets(initial: string[], context: BatchContext) {
  const [ids, setIds] = useState(() => [...initial])
  const [original] = useState(() => new Map(initial.map(id => [id, context.assets.get(id)?.revision])))
  const problem = (id: string) => {
    const asset = context.assets.get(id)
    if (!asset?.title?.trim() || !asset.revision) return '资料不完整，暂时无法确认'
    if (original.get(id) && original.get(id) !== asset.revision) return '素材版本已变化，请重新选择'
    return ''
  }
  const complete = ids.length > 0 && !ids.some(problem)
  const live = useRef(false)
  useLayoutEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])
  const current = () => live.current && context.scope === useLibraryViewStore.getState().scope
  const finish = () => {
    if (!current()) return
    const completed = new Set(ids)
    useAssetStore.setState(state => ({ bulkSelectedAssetIds: state.bulkSelectedAssetIds.filter(id => !completed.has(id)) }))
  }
  const verify = async () => {
    if (!complete || !current()) throw Error('请重新核对素材和资料库。')
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i+100)
      const rows = await requireWorkspaceClient().readSearchAssets({ ...context.library, ids: batch })
      const fresh = new Map(rows.map(row => [row.id, row.revision]))
      if (!current() || fresh.size !== batch.length ||
        batch.some(id => fresh.get(id) !== context.assets.get(id)?.revision)) {
        throw Error('素材版本已变化或资料不完整。请移除失效项或重新选择。')
      }
    }
  }
  return { context, ids, problem, current, complete, verify, finish, remove: (id: string) => setIds(old => old.filter(x => x !== id)) }
}

export function BatchTargets({ targets, disabled, status }: {
  targets: ReturnType<typeof useBatchTargets>
  disabled: boolean
  status?(id: string): string
}) {
  const { context, ids, problem, remove } = targets
  return <section className="selection-review batch-targets" aria-label="本次整理的素材">
    <h3>核对本次操作 · {ids.length} 份</h3>
    <p>按选择顺序排列。移除仅对本次操作生效。</p>
    {ids.length === 0 && <p role="status">已移除所有目标。请取消后重新选择。</p>}
    <ol>{ids.map((id, index) => {
      const asset = context.assets.get(id)
      const title = asset?.title || '正在核对素材'
      return <li key={id}>
        <span>{index+1}</span>
        <div><strong>{title}</strong>
          <small>{[asset?.aiCaption || asset?.fileName, !context.shown.has(id) && '当前未显示',
            problem(id) || status?.(id)].filter(Boolean).join(' · ')}</small>
        </div>
        <button type="button" disabled={disabled} aria-label={'移除第 '+(index+1)+' 份 '+title}
          onClick={event => {
            const item = event.currentTarget.closest('li')
            const next = item?.nextElementSibling ?? item?.previousElementSibling
            remove(id)
            next?.querySelector('button')?.focus()
          }}>移除</button>
      </li>
    })}</ol>
  </section>
}
