import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { Host } from './host.ts'
import { serve } from './mcp.ts'
import { openLab } from './launch.ts'
import { pathToFileURL } from 'node:url'

export function serveAgent(host: Host, local: boolean, transport: StdioServerTransport) {
  return serve(
    host.connect(
      'stdio',
      local
        ? ['search', 'preview', 'analyze', 'propose', 'receipt']
        : ['search', 'preview', 'propose', 'receipt'],
    ),
    transport,
  )
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.argv.includes('--local')
  const lab = await openLab({ local, visible: true })
  const server = await serveAgent(lab.host, local, new StdioServerTransport())
  const close = async () => {
    await server.close()
    await lab.close()
  }
  process.stdin.once('end', close)
}
