import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'

const SQL = `
CREATE TABLE users (id int NOT NULL, name varchar(50), role_id int, PRIMARY KEY (id)) COMMENT='用户表';
CREATE TABLE roles (id int NOT NULL, name varchar(30), PRIMARY KEY (id)) COMMENT='角色表';
CREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, total decimal(10,2), PRIMARY KEY (id)) COMMENT='订单表';
CREATE TABLE goods (id int NOT NULL, name varchar(100), price decimal(10,2), PRIMARY KEY (id)) COMMENT='商品表';
CREATE TABLE order_items (id int NOT NULL, order_id int NOT NULL, goods_id int NOT NULL, num int, PRIMARY KEY (id)) COMMENT='订单明细表';
`

describe('ER 总图布局质量', () => {
  it('实体环形分布、无节点重叠、联系居中', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单；一个订单包含多个商品；一个用户对应一个角色', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const entities = d.nodes.filter((n) => n.type === 'entity')
    const relations = d.nodes.filter((n) => n.type === 'relation')
    const attrs = d.nodes.filter((n) => n.type === 'attribute')

    // 1. 所有节点两两不重叠（允许小公差）
    for (let i = 0; i < d.nodes.length; i++) {
      for (let j = i + 1; j < d.nodes.length; j++) {
        const a = d.nodes[i]
        const b = d.nodes[j]
        const noOverlap = a.x + a.w <= b.x + 2 || b.x + b.w <= a.x + 2 || a.y + a.h <= b.y + 2 || b.y + b.h <= a.y + 2
        expect(noOverlap, `节点 ${a.label} 与 ${b.label} 重叠`).toBe(true)
      }
    }

    // 2. 实体中心到布局中心的距离大致相等（环形）
    const ex = entities.map((e) => e.x + e.w / 2)
    const ey = entities.map((e) => e.y + e.h / 2)
    const cx = ex.reduce((s, v) => s + v, 0) / ex.length
    const cy = ey.reduce((s, v) => s + v, 0) / ey.length
    const radii = entities.map((_, i) => Math.hypot(ex[i] - cx, ey[i] - cy))
    const rMin = Math.min(...radii)
    const rMax = Math.max(...radii)
    expect(rMax - rMin).toBeLessThan(30) // 环形分布：半径差小

    // 3. 联系位于两实体连线中点附近
    expect(relations.length).toBeGreaterThanOrEqual(3)
    for (const r of relations) {
      // 联系的两条关联边（连到实体）
      const relEdges = d.edges.filter((e) => e.from === r.id || e.to === r.id)
      const connected = relEdges
        .map((e) => d.nodes.find((x) => x.id === (e.from === r.id ? e.to : e.from)))
        .filter((x): x is (typeof d.nodes)[number] => !!x && x.type === 'entity')
      expect(connected.length).toBeGreaterThanOrEqual(2)
      if (connected.length < 2) continue
      const n1 = connected[0]
      const n2 = connected[1]
      const mx = (n1.x + n1.w / 2 + n2.x + n2.w / 2) / 2
      const my = (n1.y + n1.h / 2 + n2.y + n2.h / 2) / 2
      const dist = Math.hypot(r.x + r.w / 2 - mx, r.y + r.h / 2 - my)
      expect(dist).toBeLessThan(90) // 联系基本在中点附近
    }

    expect(attrs.length).toBeGreaterThan(0)
  })
})
