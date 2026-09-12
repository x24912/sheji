import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateStructure } from '../src/renderer/src/generators/structureGenerator'
import { applyGenerateMode, mergeDiagram } from '../src/renderer/src/store/mergeDiagram'
import type { Diagram, Node } from '../src/renderer/src/types/diagram'

/**
 * 增量合并：重新生成不应丢掉手工修改。
 *
 * 直接背景：用户把实体标签 "order_items / 订单明细表" 改成 "订单明细表"，
 * 再点一次「生成」就变回原样了 —— 因为旧实现是整体替换。
 */

const SQL = `
CREATE TABLE order_items (id int NOT NULL, num int, PRIMARY KEY (id)) COMMENT='订单明细表';
CREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='订单表';
`

function gen(sql = SQL): Diagram {
  const { tables } = parseSql(sql)
  const rel = mergeRelationships(tables, '', { autoInfer: true })
  return generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
}

const findNode = (d: Diagram, key: string): Node | undefined => d.nodes.find((n) => n.sourceKey === key)

describe('增量合并：保住手工修改', () => {
  it('首次生成（没有旧图）行为与旧版一致', () => {
    const fresh = gen()
    const out = applyGenerateMode(undefined, fresh, 'merge')
    expect(out.diagram.nodes).toHaveLength(fresh.nodes.length)
    expect(out.diagram.nodes.map((n) => n.sourceKey)).toEqual(fresh.nodes.map((n) => n.sourceKey))
  })

  it('改过的标签在重新生成后保留（用户报的那个问题）', () => {
    // 走真实路径：先生成一次（此时记录 sourceLabel），再改字，再点生成
    const first = applyGenerateMode(undefined, gen(), 'merge').diagram
    const entity = findNode(first, 'table:order_items')!
    expect(entity.label).toBe('order_items\n订单明细表')

    // 用户双击改成"订单明细表"
    const edited: Diagram = {
      ...first,
      nodes: first.nodes.map((n) => (n.id === entity.id ? { ...n, label: '订单明细表' } : n))
    }
    // 再点一次「生成」
    const merged = applyGenerateMode(edited, gen(), 'merge')

    const after = findNode(merged.diagram, 'table:order_items')!
    expect(after.label).toBe('订单明细表')
    expect(after.id).toBe(entity.id) // id 不变，连线与撤销历史仍指向它
    expect(merged.stats.keptLabels).toBe(1)
  })

  it('用户摆好的位置在重新生成后保留', () => {
    const first = gen()
    const entity = findNode(first, 'table:order_items')!
    const moved: Diagram = {
      ...first,
      nodes: first.nodes.map((n) => (n.id === entity.id ? { ...n, x: 999, y: 888 } : n))
    }
    const merged = applyGenerateMode(moved, gen(), 'merge')
    const after = findNode(merged.diagram, 'table:order_items')!
    expect(after.x).toBe(999)
    expect(after.y).toBe(888)
  })

  it('手工新建的节点不会被删掉', () => {
    const first = gen()
    const manual: Node = {
      id: 'manual-1',
      type: 'text',
      label: '我手写的备注',
      x: 10,
      y: 10,
      w: 120,
      h: 30
      // 注意：没有 sourceKey
    }
    const withManual: Diagram = { ...first, nodes: [...first.nodes, manual] }
    const merged = applyGenerateMode(withManual, gen(), 'merge')
    expect(merged.diagram.nodes.some((n) => n.id === 'manual-1')).toBe(true)
    expect(merged.stats.manualKept).toBe(1)
  })

  it('SQL 里删掉表后，对应的生成节点会消失（手工节点仍在）', () => {
    const first = gen()
    const manual: Node = { id: 'm1', type: 'text', label: '手工', x: 0, y: 0, w: 80, h: 24 }
    const withManual: Diagram = { ...first, nodes: [...first.nodes, manual] }
    // 新 SQL 只剩下 orders
    const shrunk = gen(`CREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='订单表';`)
    const merged = applyGenerateMode(withManual, shrunk, 'merge')

    expect(findNode(merged.diagram, 'table:order_items')).toBeUndefined()
    expect(findNode(merged.diagram, 'table:orders')).toBeDefined()
    expect(merged.diagram.nodes.some((n) => n.id === 'm1')).toBe(true)
    expect(merged.stats.removed).toBeGreaterThan(0)
  })

  it('新 SQL 增加表后，新节点作为"新增"出现', () => {
    const first = gen()
    const bigger = gen(
      SQL + `\nCREATE TABLE goods (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='商品表';`
    )
    const merged = applyGenerateMode(first, bigger, 'merge')
    expect(findNode(merged.diagram, 'table:goods')).toBeDefined()
    expect(merged.stats.added).toBeGreaterThan(0)
  })

  it('用户没动过标签时，SQL 注释变了要跟随新值', () => {
    // 先生成一次，让节点带上 sourceLabel（= 生成器当时的值）
    const first = applyGenerateMode(undefined, gen(), 'merge').diagram
    // 用户没改过任何文字；SQL 里注释变了 → 应当采用新注释，而不是把旧值当成"手工修改"
    const renamed = gen(SQL.replace("COMMENT='订单明细表'", "COMMENT='订单明细'"))
    const merged = applyGenerateMode(first, renamed, 'merge')
    const after = findNode(merged.diagram, 'table:order_items')!
    expect(after.label).toContain('订单明细')
    expect(merged.stats.keptLabels).toBe(0)
  })

  it('旧项目文件（没有 sourceLabel）保守地保留用户手上的文字', () => {
    // 旧版本保存的项目里没有 sourceLabel，无法判断是否改过；
    // 这时宁可保留用户看到的文字，也不要擅自改掉。
    const legacy = gen() // 直接来自生成器，没有 sourceLabel
    const entity = findNode(legacy, 'table:order_items')!
    expect(entity.data?.sourceLabel).toBeUndefined()
    const merged = applyGenerateMode(legacy, gen(), 'merge')
    expect(findNode(merged.diagram, 'table:order_items')!.label).toBe('order_items\n订单明细表')
  })

  it('覆盖模式：完全按新生成结果来（手工修改被丢弃）', () => {
    const first = gen()
    const entity = findNode(first, 'table:order_items')!
    const edited: Diagram = {
      ...first,
      nodes: first.nodes.map((n) => (n.id === entity.id ? { ...n, label: '我的名字' } : n))
    }
    const out = applyGenerateMode(edited, gen(), 'overwrite')
    expect(findNode(out.diagram, 'table:order_items')!.label).toBe('order_items\n订单明细表')
    expect(out.summary).toContain('覆盖')
  })

  it('结构图的重新生成同样保住改名', () => {
    const first = generateStructure({ text: '系统\n    模块A\n        功能1\n    模块B', settings: DEFAULT_SETTINGS })
    const node = first.nodes.find((n) => n.label === '模块A')!
    const edited: Diagram = {
      ...first,
      nodes: first.nodes.map((n) => (n.id === node.id ? { ...n, label: '我的模块' } : n))
    }
    const merged = applyGenerateMode(
      edited,
      generateStructure({ text: '系统\n    模块A\n        功能1\n    模块B', settings: DEFAULT_SETTINGS }),
      'merge'
    )
    expect(merged.diagram.nodes.some((n) => n.label === '我的模块')).toBe(true)
  })

  it('连线端点会跟着换到合并后的 id 上（不产生悬挂边）', () => {
    const first = gen()
    const merged = applyGenerateMode(first, gen(), 'merge')
    const ids = new Set(merged.diagram.nodes.map((n) => n.id))
    for (const e of merged.diagram.edges) {
      expect(ids.has(e.from), `边 from=${e.from} 不存在`).toBe(true)
      expect(ids.has(e.to), `边 to=${e.to} 不存在`).toBe(true)
    }
  })

  it('合并不会产生重复 id', () => {
    const first = gen()
    const merged = applyGenerateMode(first, gen(), 'merge')
    const ids = merged.diagram.nodes.map((n) => n.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('反复合并保持稳定（连点多次生成不会越并越乱）', () => {
    let d = gen()
    const anchor = findNode(d, 'table:order_items')!
    d = { ...d, nodes: d.nodes.map((n) => (n.id === anchor.id ? { ...n, label: '订单明细表', x: 500, y: 400 } : n)) }
    for (let i = 0; i < 5; i++) {
      d = mergeDiagram(d, gen()).diagram
    }
    const after = findNode(d, 'table:order_items')!
    expect(after.label).toBe('订单明细表')
    expect(after.x).toBe(500)
    expect(after.y).toBe(400)
    expect(d.nodes.map((n) => n.id).length).toBe(new Set(d.nodes.map((n) => n.id)).size)
  })
})
