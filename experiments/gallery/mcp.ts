import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { version, type Client, type Right } from './sdk.ts'

export async function serve(client: Client, transport: Transport) {
  const server = new Server({ name: 'dam-lab', version }, { capabilities: { tools: {}, resources: {} } })
  function tool<T extends z.ZodObject>(right: Right, schema: T, run: (args: z.infer<T>) => unknown) {
    return { right, input: z.toJSONSchema(schema), execute: (args: unknown) => run(schema.parse(args)) }
  }
  const id = z.strictObject({ id: z.uuid() })
  const actions = {
    search: tool(
      'search',
      z.strictObject({ query: z.string().max(500), mode: z.enum(['text', 'rrf', 'guided']).optional() }),
      (a) => client.search(a),
    ),
    start: tool(
      'analyze',
      z.strictObject({
        refs: z.array(z.uuid()).min(1).max(2),
        question: z.string(),
        consent: z.literal(true),
        requestId: z.uuid().optional(),
      }),
      (a) => client.start(a.refs, a.question, a.consent, a.requestId),
    ),
    status: tool('analyze', id, (a) => client.status(a.id)),
    cancel: tool('analyze', id, (a) => {
      client.cancel(a.id)
      return client.status(a.id)
    }),
    propose: tool(
      'propose',
      z.strictObject({
        ref: z.uuid(),
        prompt: z.string(),
        companion: z.uuid().optional(),
        requestId: z.uuid().optional(),
        analysis: z.uuid().optional(),
      }),
      (a) => client.propose(a.ref, a.prompt, a.companion, 'prompt', a.requestId, a.analysis),
    ),
    receipt: tool('receipt', id, (a) => client.receipt(a.id)),
  }
  const visible = () => Object.entries(actions).filter(([, a]) => client.discover().includes(a.right))
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: visible().map(([name, a]) => ({ name, inputSchema: { ...a.input, type: 'object' as const } })),
  }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const action = visible().find(([name]) => name === params.name)?.[1]
      if (!action) throw Error('DENIED')
      return { content: [{ type: 'text', text: JSON.stringify(await action.execute(params.arguments)) }] }
    } catch {
      return { isError: true, content: [{ type: 'text', text: 'Unavailable or invalid request' }] }
    }
  })
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({
    resourceTemplates: client.discover().includes('preview')
      ? [{ name: 'preview', uriTemplate: 'dam://preview/{ref}' }]
      : [],
  }))
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params: { uri } }) => {
    const match = /^dam:\/\/preview\/([a-f0-9-]+)$/.exec(uri)
    if (!match) throw Error('INVALID')
    return { contents: [{ uri, mimeType: 'image/png', blob: (await client.preview(match[1])).png }] }
  })
  await server.connect(transport)
  return server
}
