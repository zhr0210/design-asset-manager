import { useEffect, useState } from 'react'
import type { ActiveLibraryHostProjection } from '../../../../shared/contracts/active-library.contract'
import type { AiFolderSummary, OrganizationSnapshot } from '../../../../shared/contracts/library-organization.contract'
import { requireWorkspaceClient } from '../../../workspace-client'

export function useAiFolders(authority: ActiveLibraryHostProjection, enabled: boolean, organization?: OrganizationSnapshot | null) {
  const { identity, generation } = authority
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ identity: string; generation: string; folders: AiFolderSummary[]; error: string }>()
  useEffect(() => {
    setResult(undefined)
    if (!enabled || !identity || !generation) return
    let current = true
    void (async () => {
      try {
        const response = await requireWorkspaceClient().library.aiFolders({libraryIdentity:identity,generation})
        if (!response?.success || !Array.isArray(response.value)) throw Error('AI_FOLDERS_UNAVAILABLE')
        if (current) setResult({identity,generation,folders:response.value,error:''})
      } catch {
        if (current) setResult({identity,generation,folders:[],error:'暂时无法核对 AI 文件夹。普通文件夹仍可使用。'})
      }
    })()
    return () => { current = false }
  }, [identity, generation, enabled, attempt, organization])
  const value = enabled && result?.identity === identity && result?.generation === generation ? result : undefined
  return { folders: value?.folders ?? [], loading: enabled && !value, error: value?.error, reload: () => retry(v => v+1) }
}
