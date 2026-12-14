import {StrictJsonParser} from '../strict-json'

/** Accept plain JSON or one complete Markdown JSON fence. No prose extraction,
 * partial objects, additional blocks or executable content is interpreted. */
export function parseModelJsonContent(content: string): unknown {
  if (content.length > 131072) throw Error('MODEL_JSON_TOO_LARGE')
  const trimmed = content.trim()
  const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(trimmed)
  return new StrictJsonParser(fence ? fence[1] : trimmed, 256).parse()
}
