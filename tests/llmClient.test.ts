import { describe, expect, it } from 'vitest'
import { extractIndentText, extractJson } from '../src/renderer/src/llm/client'

describe('extractJson', () => {
  it('纯 JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 })
  })

  it('```json 围栏剥离', () => {
    const r = extractJson('```json\n[{"from":"users","to":"orders"}]\n```')
    expect(r).toEqual([{ from: 'users', to: 'orders' }])
  })

  it('前后缀杂音剥离', () => {
    const r = extractJson('好的，结果如下：\n{"ok":true}\n希望有帮助')
    expect(r).toEqual({ ok: true })
  })

  it('非法 JSON 抛出', () => {
    expect(() => extractJson('不是JSON')).toThrow()
  })
})

describe('extractIndentText', () => {
  it('围栏剥离', () => {
    const r = extractIndentText('```text\n系统\n    用户管理\n```')
    expect(r).toBe('系统\n    用户管理')
  })

  it('无围栏原样返回（去首尾空白）', () => {
    expect(extractIndentText('  \n系统\n    用户管理\n  ')).toBe('系统\n    用户管理')
  })
})
