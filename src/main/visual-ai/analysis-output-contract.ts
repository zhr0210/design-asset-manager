/** Fixed Main-owned recipe schemas. No client or model metadata can supply
 * arbitrary grammar. llama.cpp b11429 supports this object/string/array subset;
 * whitespace, normalization and finish reasons remain post-generation checks. */
export type AnalysisOutputContract = 'caption-v1' | 'tags-nfkc-lower-v1' | 'visual-ai-v1' | 'minicpm-text-v2' | 'analysis-text-v1' | 'analysis-style-v1'
const caption = { type: 'string', minLength: 1, maxLength: 240 }
const tags = { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 80 } }
const schemas = {
  'analysis-style-v1': {
    type: 'object', required: ['style'], additionalProperties: false,
    properties: {
      style: { type: 'array', maxItems: 4, items: { type: 'string', minLength: 1, maxLength: 40 } },
    },
  },
  'minicpm-text-v2': {
    type: 'object', required: ['text'], additionalProperties: false,
    properties: {
      text: {
        anyOf: [
          {
            type: 'object', required: ['state', 'text'], additionalProperties: false,
            properties: {
              state: { type: 'string', enum: ['empty'] },
              text: { type: 'string', enum: [''] },
            },
          },
          {
            type: 'object', required: ['state', 'text'], additionalProperties: false,
            properties: {
              state: { type: 'string', enum: ['read', 'partial'] },
              text: { type: 'string' },
            },
          },
        ],
      },
    },
  },
  'analysis-text-v1': {
    type: 'object', required: ['text'], additionalProperties: false,
    properties: {
      text: {
        type: 'object', required: ['state', 'text'], additionalProperties: false,
        properties: {
          state: { type: 'string', enum: ['read', 'empty', 'partial'] },
          text: { type: 'string' },
        },
      },
    },
  },
  'caption-v1': { type: 'object', properties: { caption }, required: ['caption'], additionalProperties: false },
  'tags-nfkc-lower-v1': { type: 'object', properties: { tags }, required: ['tags'], additionalProperties: false },
  'visual-ai-v1': { type: 'object', properties: { caption: { type: 'string', maxLength: 16000 },
    ocrText: { type: 'string', maxLength: 0 }, prompt: { type: 'string', minLength: 1, maxLength: 16000 }, tags },
    required: ['caption', 'ocrText', 'prompt', 'tags'], additionalProperties: false },
} as const
export function analysisOutputSchema(contract: AnalysisOutputContract) {
  if (!Object.hasOwn(schemas, contract)) throw Error('LOCAL_OUTPUT_CONTRACT_UNSUPPORTED')
  return schemas[contract]
}
