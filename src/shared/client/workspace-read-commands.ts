/** Reads may reconcile an interrupted connection. Unknown commands stay blocked. */
const reads = new Set([
  'vectors:stored', 'assistant:models', 'assistant:status', 'assistant:read', 'inference-host:read', 'local-inference:read',
  'app:build-identity', 'app:capabilities',
  'workspace:transition-pending', 'drafts:list', 'files:pending',
  'library:inspect', 'library:add:inspect', 'library:media:read-preview',
  'library-trash:inspect', 'library-trash:list',
  'creative-notes:read', 'asset-usage:read', 'smart-filters:read', 'library-organization:read', 'library-organization:ai-folders', 'library-organization:preview-colors', 'library-notebook:read',
  'work-media:status', 'library-recovery:list',
  'legacy-readonly:inspect', 'legacy-readonly:list', 'legacy-readonly:search', 'legacy-readonly:media-preview', 'legacy-readonly:media-original',
  'settings:load', 'ai-backend:list',
  'ai-connection:active-logins', 'ai-connection:credential-status',
  'ai-connection:login-status', 'ai-connection:current-login', 'ai-connection:auth-diagnostic',
  'ai-acceptance:status', 'background-ocr:read', 'asset-ocr:status', 'asset-ocr:read',
  'background-analysis:read', 'basic-analysis:inspect', 'basic-analysis:captions', 'basic-analysis:attempts', 'independent-tags:read', 'tag-recovery:list', 'managed-vision:status', 'managed-models:read', 'ai-resources:read', 'ai-resources:diagnostics',
  'tag-batch:inspect', 'tag-execution:inspect', 'tag-execution:read',
  'visual-ai:backends', 'visual-ai:inspect', 'visual-ai:results',
  'assets:list',
  'asset-search:query', 'asset-search:status', 'asset-search:read-assets',
  'retrieval-models:read',
  'asset-retrieval:coverage','asset-retrieval:query','asset-retrieval:review-similarity',
  'tag:get', 'tag:list', 'tag:search', 'asset-tag:list-by-asset',
  'tag-search:assets', 'tag-search:untagged',
  'model-library-workspace:summarize'
])
export const isWorkspaceReadCommand = (command: string) => reads.has(command)
