import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCaption } from '../src/main/visual-ai/caption-recipe'
import { parseIndependentTags } from '../src/main/independent-tags/tag-recipe'
const response = (content:string,finish_reason='stop') => ({choices:[{message:{content},finish_reason}]})

test('Qwen 2B complete fenced JSON response preserves the validated caption and tag contracts', () => {
  const caption = '一杯深棕色的浓缩咖啡，盛在红白相间的陶瓷杯中，置于同色系的碟子上，旁边放着一把银色小勺，整个画面置于温暖的木质桌面上。'
  assert.equal(parseCaption(response('```json\n{\n  "caption": '+JSON.stringify(caption)+'\n}\n```')),caption)
  assert.deepEqual(parseIndependentTags(response('```json\n{"tags":["咖啡杯","木质桌面"]}\n```')),['咖啡杯','木质桌面'])
})
test('fences cannot bypass truncation, extra prose, unknown fields or limits', () => {
  for (const content of ['说明\n```json\n{"caption":"咖啡"}\n```','```json\n{"caption":"咖啡"}\n```\n另一段',
    '```json\n{"caption":"咖啡","prompt":"未知"}\n```','```json\n{"caption":"咖啡"}',
    '```json\n{"caption":"'+ '杯'.repeat(241)+'"}\n```']) assert.throws(()=>parseCaption(response(content)),/CAPTION_OUTPUT_INVALID/)
  assert.throws(()=>parseCaption(response('```json\n{"caption":"咖啡"}\n```','length')),/CAPTION_OUTPUT_TRUNCATED/)
  assert.throws(()=>parseIndependentTags(response('```json\n{"tags":["咖啡"],"caption":"额外"}\n```')),/TAG_OUTPUT_INVALID/)
})

test('a second value cannot silently replace a model field, including escaped names inside a fence', () => {
  assert.throws(()=>parseIndependentTags(response('{"tags":["六月"],"tags":["七月"]}')),/TAG_OUTPUT_INVALID/)
  assert.throws(()=>parseCaption(response('\x60\x60\x60json\n{"caption":"六月","capt\\u0069on":"七月"}\n\x60\x60\x60')),/CAPTION_OUTPUT_INVALID/)
  const caption = '7:30 · 引号 "caption": 与 \\ 标点'
  assert.equal(parseCaption(response(JSON.stringify({caption}))),caption)
})

test('a response cannot end with half of a character or an unbounded JSON structure',()=>{
  assert.throws(()=>parseCaption(response('{"caption":"poster\\ud800"}')),/CAPTION_OUTPUT_INVALID/)
  assert.throws(()=>parseCaption(response('{"caption":"poster"}'+' '.repeat(150000))),/CAPTION_OUTPUT_INVALID/)
  assert.equal(parseCaption(response('{"caption":"\\ud83c\\udf08"}')),'🌈')
})
