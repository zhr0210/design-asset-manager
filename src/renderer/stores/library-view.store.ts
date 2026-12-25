import { create } from 'zustand'
import {clearCanvasSession} from '../components/library/canvas/canvas-session'
import { type AssetDescriptionDraft, completeDescriptionDraft } from '../../shared/workflows/asset-description-draft.workflow'
import { holdWorkspaceDraft, removeWorkspaceDraft } from '../workspace-drafts'

interface ViewState {
  scope: string | null
  prompts: Record<string, string>
  descriptions: Record<string, AssetDescriptionDraft>
  setScope(scope: string | null): void
  setPrompt(assetId: string, value: string): void
  setDescription(assetId: string, value: AssetDescriptionDraft): void
  finishDescription(assetId: string, value: string, expected: string): void
  acceptDrafts(assetId: string, patch: { promptDraft?: string; descriptionDraft?: AssetDescriptionDraft }): void
}

function syncDraft(assetId: string, patch: { promptDraft?: string; descriptionDraft?: AssetDescriptionDraft }) {
  const scope = useLibraryViewStore.getState().scope
  if (scope && scope !== 'compatibility') {
    const [libraryIdentity, generation] = JSON.parse(scope) as [string, string]
    if (patch.descriptionDraft) {
      const draftScope = { libraryIdentity, generation, kind: 'description' as const, entityId: assetId }
      if (patch.descriptionDraft.value === patch.descriptionDraft.baseCaption) removeWorkspaceDraft(draftScope)
      else holdWorkspaceDraft(draftScope, patch.descriptionDraft.value, patch.descriptionDraft.baseCaption)
    }
    if (patch.promptDraft !== undefined) {
      const draftScope = { libraryIdentity, generation, kind: 'prompt' as const, entityId: assetId }
      if (patch.promptDraft) holdWorkspaceDraft(draftScope, patch.promptDraft, '')
      else removeWorkspaceDraft(draftScope)
    }
  }
}

export const useLibraryViewStore = create<ViewState>((set, get) => ({
  scope: null, prompts: {}, descriptions: {},
  setScope: scope => { if (scope !== get().scope) { clearCanvasSession(); set({ scope, prompts: {}, descriptions: {} }) } },
  setPrompt: (assetId, value) => { const text = value.slice(0, 32000); set(state => ({ prompts: { ...state.prompts, [assetId]: text } })); syncDraft(assetId, { promptDraft: text }) },
  setDescription: (assetId, value) => { set(state => ({ descriptions: { ...state.descriptions, [assetId]: value } })); syncDraft(assetId, { descriptionDraft: value }) },
  finishDescription: (assetId, value, expected) => { get().setDescription(assetId, completeDescriptionDraft(get().descriptions[assetId], value, expected)) },
  acceptDrafts: (assetId, patch) => {
    set(state => ({
      ...(patch.promptDraft === undefined ? {} : { prompts: { ...state.prompts, [assetId]: patch.promptDraft } }),
      ...(patch.descriptionDraft === undefined ? {} : { descriptions: { ...state.descriptions, [assetId]: patch.descriptionDraft } })
    }))
  },
}))
export const libraryViewScope = (identity: string, generation: string) => JSON.stringify([identity, generation])
