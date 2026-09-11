import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateErd } from '../src/renderer/src/generators/erdGenerator'
import { generateUsecase } from '../src/renderer/src/generators/usecaseGenerator'
import { generateStructure } from '../src/renderer/src/generators/structureGenerator'
import { generateFlowchart } from '../src/renderer/src/generators/flowchartGenerator'
import { resolveOverlaps } from '../src/renderer/src/layout/polish'
import { layoutTree } from '../src/renderer/src/layout/treeLayout'
import { edgeRouteFor } from '../src/renderer/src/utils/geom'
import type { Node } from '../src/renderer/src/types/diagram'

/**
 * 版面质量回归测试。
 *
 * 这些断言对应的是实际修掉过的观感缺陷，数值都留了余量，
 * 目的是"防止再次退化"，而不是把当前像素级结果钉死：
 *  - E-R 总图曾因过时的弦长公式画成 2581×2569（利用率 3%）
 *  - 用例图曾因全局网格布局让角色连线横穿前面所有用例（14 处穿节点）
 *  - 布局收尾曾把属性椭圆推到别的实体里面（1722px² 重叠）
 */

const SQL = `
CREATE TABLE users (id int NOT NULL, username varchar(50), role_id int, PRIMARY KEY (id)) COMMENT='用户表';
CREATE TABLE roles (id int NOT NULL, name varchar(30), PRIMARY KEY (id)) COMMENT='角色表';
CREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, total decimal(10,2), PRIMARY KEY (id)) COMMENT='订单表';
CREATE TABLE goods (id int NOT NULL, name varchar(100), price decimal(10,2), PRIMARY KEY (id)) COMMENT='商品表';
CREATE TABLE order_items (id int NOT NULL, order_id int NOT NULL, goods_id int NOT NULL, num int, PRIMARY KEY (id)) COMMENT='订单明细表';
`

function rectsOverlap(a: Node, b: Node, pad = 0): number {
  const ox = Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad)
  const oy = Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad)
  return ox > 0 && oy > 0 ? ox * oy : 0
}

function boundingBox(nodes: Node[]): { w: number; h: number } {
  if (nodes.length === 0) return { w: 0, h: 0 }
  const minX = Math.min(...nodes.map((n) => n.x))
  const minY = Math.min(...nodes.map((n) => n.y))
  const maxX = Math.max(...nodes.map((n) => n.x + n.w))
  const maxY = Math.max(...nodes.map((n) => n.y + n.h))
  return { w: maxX - minX, h: maxY - minY }
}

describe('E-R 总图：版面利用率', () => {
  it('画布不应被撑到离谱的尺寸（回归：2581×2569）', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单；一个订单包含多个商品', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const box = boundingBox(d.nodes)
    // 5 张表（含全部属性椭圆）在一张论文插图里不该超过 1600px
    expect(Math.max(box.w, box.h)).toBeLessThan(1600)
    // 利用率 ≥ 9%（旧实现只有 3%；8 张表的用例约 15%）
    const nodeArea = d.nodes.reduce((s, n) => s + n.w * n.h, 0)
    expect(nodeArea / (box.w * box.h)).toBeGreaterThan(0.09)
  })

  it('所有节点两两不重叠（回归：属性被推到实体里）', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    for (let i = 0; i < d.nodes.length; i++) {
      for (let j = i + 1; j < d.nodes.length; j++) {
        const area = rectsOverlap(d.nodes[i], d.nodes[j])
        expect(area, `${d.nodes[i].label} ∩ ${d.nodes[j].label} = ${area}px²`).toBe(0)
      }
    }
  })

  it('属性留在归属实体的扇区内（回归：被推挤到隔壁实体那边）', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const entities = d.nodes.filter((n) => n.type === 'entity')
    const cx = entities.reduce((s, e) => s + e.x + e.w / 2, 0) / entities.length
    const cy = entities.reduce((s, e) => s + e.y + e.h / 2, 0) / entities.length
    // 扇区半角：2π/n 的 86%（与生成器里的 SECTOR_FILL 一致），再留一点舍入余量
    const halfSector = ((2 * Math.PI) / entities.length) * 0.86 * 0.5
    const norm = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a))
    for (const e of d.edges) {
      const from = d.nodes.find((n) => n.id === e.from)
      const to = d.nodes.find((n) => n.id === e.to)
      if (!from || !to) continue
      if (from.type !== 'entity' || to.type !== 'attribute') continue
      const ec = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
      const ac = { x: to.x + to.w / 2, y: to.y + to.h / 2 }
      const base = Math.atan2(ec.y - cy, ec.x - cx)
      const diff = norm(Math.atan2(ac.y - ec.y, ac.x - ec.x) - base)
      expect(
        Math.abs(diff),
        `属性「${to.label}」偏离「${from.label}」扇区 ${((Math.abs(diff) * 180) / Math.PI).toFixed(0)}°`
      ).toBeLessThanOrEqual(halfSector + 0.03)
      // 距离也要合理（旧实现密集时会外推到 300px 以外）
      expect(Math.hypot(ac.x - ec.x, ac.y - ec.y)).toBeLessThan(280)
    }
  })
})

describe('用例图：角色连线不应横穿别的用例', () => {
  it('角色与其用例在系统边界同侧、连线不经过第三个用例', () => {
    const d = generateUsecase({
      text: '普通用户\n    浏览商品\n    加入购物车\n    提交订单\n管理员\n    登录后台\n    商品管理\n    订单管理',
      settings: DEFAULT_SETTINGS,
      roleMode: 'multi',
      systemTitle: '在线购物'
    })
    const byId = new Map(d.nodes.map((n) => [n.id, n]))
    const usecases = d.nodes.filter((n) => n.type === 'usecase')
    for (const e of d.edges) {
      const from = byId.get(e.from)
      const to = byId.get(e.to)
      if (!from || !to || from.type !== 'role') continue
      // 要用实际渲染的那条折线判定（连线是显式折点走走廊，不是直线）
      const pts = edgeRouteFor(e, from, to, d.nodes)
      for (const uc of usecases) {
        if (uc.id === to.id) continue
        const k = Math.SQRT1_2
        const rx = {
          x: uc.x + uc.w / 2 - (uc.w / 2) * k,
          y: uc.y + uc.h / 2 - (uc.h / 2) * k,
          w: uc.w * k,
          h: uc.h * k
        }
        let hits = 0
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i]
          const b = pts[i + 1]
          for (let s = 0; s <= 20; s++) {
            const t = s / 20
            const px = a.x + (b.x - a.x) * t
            const py = a.y + (b.y - a.y) * t
            if (px > rx.x && px < rx.x + rx.w && py > rx.y && py < rx.y + rx.h) hits++
          }
        }
        expect(hits, `角色「${from.label}」→「${to.label}」穿过了「${uc.label}」`).toBe(0)
      }
    }
  })
})

describe('布局收尾：可移动节点只能离开固定节点', () => {
  it('属性被推到远离固定节点的方向，而不是推进去', () => {
    const fixed: Node = { id: 'f', type: 'entity', label: '固定', x: 100, y: 100, w: 100, h: 60 }
    // 属性起始位置在固定节点的左侧边缘（旧实现会继续往左推，仍然重叠）
    const attr: Node = { id: 'a', type: 'attribute', label: '属性', x: 150, y: 110, w: 80, h: 40 }
    const nodes = [fixed, attr]
    resolveOverlaps(nodes, { movable: (n) => n.type === 'attribute', gap: 10, maxShift: 400 })
    expect(rectsOverlap(fixed, attr, 0)).toBe(0)
  })

  it('额外障碍也会被避让', () => {
    const attr: Node = { id: 'a', type: 'attribute', label: '属性', x: 200, y: 200, w: 80, h: 40 }
    const nodes = [attr]
    resolveOverlaps(nodes, {
      movable: () => true,
      gap: 10,
      maxShift: 400,
      obstacles: [{ x: 200, y: 200, w: 80, h: 40 }]
    })
    const moved = attr.x !== 200 || attr.y !== 200
    expect(moved).toBe(true)
  })
})

describe('树形布局：兄弟间距均匀', () => {
  it('同一父节点下的子节点间距一致（回归：30px~248px 不均）', () => {
    interface TN {
      id: string
      label: string
      children: TN[]
      w: number
      h: number
    }
    const mk = (id: string, label: string, w: number, children: TN[] = []): TN => ({ id, label, children, w, h: 42 })
    const tree: TN[] = [
      mk('r', '系统', 96, [mk('a', '模块一', 96, [mk('a1', '功能1', 96), mk('a2', '功能2', 96)]), mk('b', '模块二', 96)])
    ]
    const pos = layoutTree(tree, {
      direction: 'tb',
      nodeGap: 30,
      levelGap: 150,
      rootX: 0,
      rootY: 0
    })
    const a1 = pos.get('a1')!
    const a2 = pos.get('a2')!
    // 两个叶子间距 = nodeGap
    expect(Math.round(a2.x - a1.x - 96)).toBe(30)
  })

  it('判断节点宽度不会把子节点推开', () => {
    const d = generateFlowchart({
      text: '开始\n账号密码是否正确？\n    是-1\n        登录成功\n    否-1\n        提示错误',
      settings: DEFAULT_SETTINGS
    })
    const kids = new Map<string, Node[]>()
    for (const e of d.edges) {
      const to = d.nodes.find((n) => n.id === e.to)!
      const arr = kids.get(e.from) ?? []
      arr.push(to)
      kids.set(e.from, arr)
    }
    for (const [, list] of kids) {
      const sorted = [...list].sort((a, b) => a.x - b.x)
      const gaps: number[] = []
      for (let i = 0; i < sorted.length - 1; i++) gaps.push(sorted[i + 1].x - (sorted[i].x + sorted[i].w))
      const spread = Math.max(...gaps) - Math.min(...gaps)
      expect(spread, `兄弟间距 ${gaps.join('/')} 差异过大`).toBeLessThan(10)
    }
  })
})

describe('流程图/结构图：不重叠', () => {
  it('结构图节点两两不重叠', () => {
    const d = generateStructure({
      text: '在线购物系统\n    用户管理\n        注册\n        登录\n        个人信息\n    商品管理\n        发布\n        分类管理\n    订单管理\n        查询\n        取消',
      settings: DEFAULT_SETTINGS
    })
    for (let i = 0; i < d.nodes.length; i++) {
      for (let j = i + 1; j < d.nodes.length; j++) {
        expect(rectsOverlap(d.nodes[i], d.nodes[j])).toBe(0)
      }
    }
  })
})

describe('ERD：跨层连线不穿表', () => {
  it('层内排序后没有连线穿过第三张表', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErd({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const byId = new Map(d.nodes.map((n) => [n.id, n]))
    for (const e of d.edges) {
      const from = byId.get(e.from)!
      const to = byId.get(e.to)!
      const a = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
      const b = { x: to.x + to.w / 2, y: to.y + to.h / 2 }
      for (const n of d.nodes) {
        if (n.id === from.id || n.id === to.id) continue
        let inside = 0
        for (let s = 1; s < 40; s++) {
          const t = s / 40
          const px = a.x + (b.x - a.x) * t
          const py = a.y + (b.y - a.y) * t
          if (px > n.x && px < n.x + n.w && py > n.y && py < n.y + n.h) inside++
        }
        // 中心直连只允许"擦边"，不允许横穿
        expect(inside, `${from.label}→${to.label} 穿过 ${n.label}`).toBeLessThan(3)
      }
    }
  })
})
