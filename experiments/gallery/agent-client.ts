import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
export function callTool(agent: Client) {
  return async (name: string, args: Record<string, unknown>) => {
    const result = await agent.callTool({ name, arguments: args })
    if (result.isError || !Array.isArray(result.content) || result.content[0]?.type !== 'text')
      throw Error(name)
    return JSON.parse(result.content[0].text)
  }
}
