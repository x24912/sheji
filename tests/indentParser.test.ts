import { describe, expect, it } from 'vitest'
import { countNodes, parseIndentText, treeDepth } from '../src/renderer/src/parsers/indentParser'

describe('parseIndentText 缩进文本解析', () => {
  it('基础层级：三级结构', () => {
    const r = parseIndentText(`
用户管理
    用户列表
        查询用户
        添加用户
    角色管理
`)
    expect(r.errors).toEqual([])
    expect(r.roots).toHaveLength(1)
    expect(r.roots[0].label).toBe('用户管理')
    expect(r.roots[0].children.map((c) => c.label)).toEqual(['用户列表', '角色管理'])
    expect(r.roots[0].children[0].children.map((c) => c.label)).toEqual(['查询用户', '添加用户'])
  })

  it('多个顶层节点', () => {
    const r = parseIndentText('订单管理\n    订单查询\n商品管理\n    商品上架')
    expect(r.roots.map((n) => n.label)).toEqual(['订单管理', '商品管理'])
    expect(countNodes(r.roots)).toBe(4)
  })

  it('是-2 / 否-5 分支语法', () => {
    const r = parseIndentText(`
开始登录
输入账号密码
提交登录请求
账号密码是否正确？
    是-2
        登录成功
        进入首页
    否-3
        提示账号或密码错误
        返回重新输入
`)
    const decision = r.roots.find((n) => n.label === '账号密码是否正确？')
    expect(decision).toBeDefined()
    expect(decision!.children.map((c) => c.label)).toEqual(['是', '否'])
    expect(decision!.children[0].branch).toBe('是')
    expect(decision!.children[0].children.map((c) => c.label)).toEqual(['登录成功', '进入首页'])
    expect(decision!.children[1].branch).toBe('否')
  })

  it('tab 与空格混用归一', () => {
    const r = parseIndentText('系统\n\t用户\n\t\t新增\n    商品')
    expect(r.roots[0].children.map((c) => c.label)).toEqual(['用户', '商品'])
  })

  it('空行与注释跳过', () => {
    const r = parseIndentText('# 注释行\n系统\n\n    # 子注释\n    用户')
    expect(r.roots.map((n) => n.label)).toEqual(['系统'])
    expect(r.roots[0].children[0].label).toBe('用户')
  })

  it('缩进跳级容错（0 → 8 空格按下一级处理）', () => {
    const r = parseIndentText('A\n        B\nC')
    expect(r.roots.map((n) => n.label)).toEqual(['A', 'C'])
    expect(r.roots[0].children[0].label).toBe('B')
  })

  it('空输入', () => {
    const r = parseIndentText('   \n  ')
    expect(r.roots).toEqual([])
  })

  it('树深度', () => {
    const r = parseIndentText('A\n  B\n    C\n  D')
    expect(treeDepth(r.roots)).toBe(3)
  })
})
