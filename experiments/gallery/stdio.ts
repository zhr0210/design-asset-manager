import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Host } from './host.ts'
import { serve } from './mcp.ts'
import { infer } from './local.ts'
const local = process.argv.includes('--local')
const host = await Host.open({ infer: local ? infer : undefined })
const server = await serve(
  host.connect(
    'stdio',
    local
      ? ['search', 'preview', 'analyze', 'propose', 'receipt']
      : ['search', 'preview', 'propose', 'receipt'],
  ),
  new StdioServerTransport(),
)
server.onclose = () => host.close()
