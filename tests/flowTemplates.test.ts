import { describe, expect, it } from 'vitest'
import {
  FLOW_TEMPLATES,
  instantiateTemplate,
  templateSize,
  type TemplateNode
} from '../src/renderer/src/generators/flowTemplates'
import { edgeRouteFor, type Pt } from '../src/renderer/src/utils/geom'

/**
 * 矩形相交判定：贴边（间隙 0）不算相交，所以用严格小于。
 * 版式允许两个节点刚好相邻（层间距 60 是净距），不能把相邻误判成重叠。
 */
function intersects(a: TemplateNode, b: TemplateNode): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** 水平方向有重叠（可视为同一列的邻居）时的竖直净距；水平不重叠返回 Infinity */
function vGap(a: TemplateNode, b: TemplateNode): number {
  if (a.x >= b.x + b.w || b.x >= a.x + a.w) return Infinity
  return Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h)
}

/** 竖直方向有重叠（同一行的邻居）时的水平净距；竖直不重叠返回 Infinity */
function hGap(a: TemplateNode, b: TemplateNode): number {
  if (a.y >= b.y + b.h || b.y >= a.y + a.h) return Infinity
  return Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w)
}

/**
 * 线段与矩形是否相交（Liang-Barsky 裁剪）。
 * 矩形先内缩 EPS：连线贴着节点边缘走、或只是擦过一个角，都不算"穿越"，
 * 否则版式里那些恰好共线的相邻节点会把合法走线误判成穿图。
 */
function segHitsRect(a: Pt, b: Pt, r: TemplateNode, eps = 2): boolean {
  const x0 = r.x + eps
  const x1 = r.x + r.w - eps
  const y0 = r.y + eps
  const y1 = r.y + r.h - eps
  if (x1 <= x0 || y1 <= y0) return false
  const dx = b.x - a.x
  const dy = b.y - a.y
  const p = [-dx, dx, -dy, dy]
  const q = [a.x - x0, x1 - a.x, a.y - y0, y1 - a.y]
  let t0 = 0
  let t1 = 1
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false
      continue
    }
    const t = q[i] / p[i]
    if (p[i] < 0) t0 = Math.max(t0, t)
    else t1 = Math.min(t1, t)
    if (t0 > t1) return false
  }
  return true
}

/** 自增 id 工厂：让 instantiateTemplate 的结果完全确定，断言才写得死 */
function counter(prefix = 'id'): { next: () => string; count: () => number } {
  let k = 0
  return { next: () => `${prefix}${k++}`, count: () => k }
}

describe('自研流程模板：清单', () => {
  it('三个模板齐全，id / 名称 / 描述都不为空', () => {
    expect(FLOW_TEMPLATES.map((t) => t.id)).toEqual(['login', 'payment', 'approval'])
    for (const t of FLOW_TEMPLATES) {
      expect(t.name.length).toBeGreaterThan(0)
      expect(t.description.length).toBeGreaterThan(0)
    }
  })
})

for (const tpl of FLOW_TEMPLATES) {
  describe(`模板 ${tpl.id}（${tpl.name}）`, () => {
    it('节点数 ≥ 8，且边用合法下标引用节点', () => {
      expect(tpl.nodes.length).toBeGreaterThanOrEqual(8)
      // 边用下标引用节点，越界会在 instantiateTemplate 里静默生成 undefined id
      for (const e of tpl.edges) {
        expect(Number.isInteger(e.from), `from=${e.from}`).toBe(true)
        expect(Number.isInteger(e.to), `to=${e.to}`).toBe(true)
        expect(e.from).toBeGreaterThanOrEqual(0)
        expect(e.from).toBeLessThan(tpl.nodes.length)
        expect(e.to).toBeGreaterThanOrEqual(0)
        expect(e.to).toBeLessThan(tpl.nodes.length)
      }
    })

    it('至少包含一个 start 与一个 end', () => {
      expect(tpl.nodes.some((n) => n.type === 'start')).toBe(true)
      expect(tpl.nodes.some((n) => n.type === 'end')).toBe(true)
    })

    it('每个判断节点恰好两条出边，分支分别是 是 / 否', () => {
      const decisions = tpl.nodes
        .map((n, i) => ({ n, i }))
        .filter((x) => x.n.type === 'decision')
      // 没有判断节点的话下面的循环会空转，先兜住
      expect(decisions.length).toBeGreaterThan(0)
      for (const { n, i } of decisions) {
        const outs = tpl.edges.filter((e) => e.from === i)
        expect(outs, `判断节点「${n.label}」的出边数`).toHaveLength(2)
        // '否'(U+5426) 的码位小于 '是'(U+662F)，默认排序即 ['否','是']
        expect(outs.map((e) => e.branch).sort(), `判断节点「${n.label}」的分支`).toEqual(['否', '是'])
        // 两条分支必须指向不同节点，否则"是/否"走同一条路等于没分支
        expect(outs[0].to).not.toBe(outs[1].to)
      }
    })

    it('没有两个节点矩形相交（含贴边为 0 的相邻判定）', () => {
      for (let i = 0; i < tpl.nodes.length; i++) {
        for (let j = i + 1; j < tpl.nodes.length; j++) {
          const a = tpl.nodes[i]
          const b = tpl.nodes[j]
          expect(intersects(a, b), `「${a.label}」与「${b.label}」重叠`).toBe(false)
        }
      }
    })

    it('版式间距：同列（水平重叠）层间距 ≥ 60，同行（竖直重叠）列间距 ≥ 40', () => {
      for (let i = 0; i < tpl.nodes.length; i++) {
        for (let j = i + 1; j < tpl.nodes.length; j++) {
          const a = tpl.nodes[i]
          const b = tpl.nodes[j]
          const v = vGap(a, b)
          if (v !== Infinity) {
            expect(v, `「${a.label}」与「${b.label}」的竖直净距`).toBeGreaterThanOrEqual(60)
          }
          const h = hGap(a, b)
          if (h !== Infinity) {
            expect(h, `「${a.label}」与「${b.label}」的水平净距`).toBeGreaterThanOrEqual(40)
          }
        }
      }
    })

    it('相对坐标从 (0,0) 开始：origin 就是包围盒左上角', () => {
      expect(Math.min(...tpl.nodes.map((n) => n.x))).toBe(0)
      expect(Math.min(...tpl.nodes.map((n) => n.y))).toBe(0)
    })

    it('templateSize 与实际节点包围盒一致', () => {
      const size = templateSize(tpl)
      const minX = Math.min(...tpl.nodes.map((n) => n.x))
      const minY = Math.min(...tpl.nodes.map((n) => n.y))
      const maxX = Math.max(...tpl.nodes.map((n) => n.x + n.w))
      const maxY = Math.max(...tpl.nodes.map((n) => n.y + n.h))
      expect(size).toEqual({ w: maxX - minX, h: maxY - minY })
      expect(size.w).toBeGreaterThan(0)
      expect(size.h).toBeGreaterThan(0)
    })

    it('instantiateTemplate：坐标平移取整、边带箭头、id 全部指向生成的节点', () => {
      // origin 故意取小数，验证"相对坐标 + origin"之后确实做了取整
      const origin = { x: 120.5, y: 40.25 }
      const ids = counter()
      const { nodes, edges } = instantiateTemplate(tpl, origin, ids.next)

      // 每个节点 / 每条边各取一次 id，且互不重复
      expect(ids.count()).toBe(tpl.nodes.length + tpl.edges.length)
      expect(new Set(nodes.map((n) => n.id)).size).toBe(nodes.length)
      expect(new Set(edges.map((e) => e.id)).size).toBe(edges.length)
      expect(nodes).toHaveLength(tpl.nodes.length)
      expect(edges).toHaveLength(tpl.edges.length)

      tpl.nodes.forEach((t, i) => {
        expect(nodes[i].x, `「${t.label}」的 x`).toBe(Math.round(t.x + origin.x))
        expect(nodes[i].y, `「${t.label}」的 y`).toBe(Math.round(t.y + origin.y))
        expect(nodes[i].w).toBe(t.w)
        expect(nodes[i].h).toBe(t.h)
        expect(nodes[i].type).toBe(t.type)
        expect(nodes[i].label).toBe(t.label)
      })

      const nodeIds = new Set(nodes.map((n) => n.id))
      tpl.edges.forEach((t, i) => {
        // 流程图连线必须带箭头
        expect(edges[i].arrow).toBe('end')
        expect(nodeIds.has(edges[i].from), `边 from=${edges[i].from} 不存在`).toBe(true)
        expect(nodeIds.has(edges[i].to), `边 to=${edges[i].to} 不存在`).toBe(true)
        // 下标映射到对应节点的 id
        expect(edges[i].from).toBe(nodes[t.from].id)
        expect(edges[i].to).toBe(nodes[t.to].id)
        if (t.branch) {
          expect(edges[i].branch).toBe(t.branch)
          expect(edges[i].label).toBe(t.branch)
        } else {
          expect(edges[i].branch).toBeUndefined()
        }
      })
    })

    it('instantiateTemplate：origin 为 (0,0) 时坐标与模板完全一致', () => {
      const ids = counter('n')
      const { nodes } = instantiateTemplate(tpl, { x: 0, y: 0 }, ids.next)
      tpl.nodes.forEach((t, i) => {
        expect(nodes[i].x).toBe(t.x)
        expect(nodes[i].y).toBe(t.y)
      })
    })

    it('版式：用生产路由算出的连线不穿越任何其它节点', () => {
      // 直接拿 utils/geom 的正交路由来验版式 —— 画布上真正画出来的就是这条路径，
      // 自己另写一套"理想走线"来断言等于自说自话。
      const ids = counter('r')
      const { nodes, edges } = instantiateTemplate(tpl, { x: 0, y: 0 }, ids.next)
      for (const e of edges) {
        const from = nodes.find((n) => n.id === e.from)
        const to = nodes.find((n) => n.id === e.to)
        expect(from).toBeDefined()
        expect(to).toBeDefined()
        if (!from || !to) continue
        const pts = edgeRouteFor(e, from, to, nodes)
        expect(pts.length).toBeGreaterThanOrEqual(2)
        for (const other of nodes) {
          if (other.id === from.id || other.id === to.id) continue
          for (let i = 0; i < pts.length - 1; i++) {
            expect(
              segHitsRect(pts[i], pts[i + 1], other),
              `边「${from.label}」→「${to.label}」穿过「${other.label}」`
            ).toBe(false)
          }
        }
      }
    })
  })
}

describe('instantiateTemplate：同一张图里插入多次', () => {
  it('共用一个 id 工厂时 id 全局唯一，且各自的边只引用自己那张图的节点', () => {
    const ids = counter('g')
    const a = instantiateTemplate(FLOW_TEMPLATES[0], { x: 0, y: 0 }, ids.next)
    const b = instantiateTemplate(FLOW_TEMPLATES[1], { x: 600, y: 0 }, ids.next)
    const allIds = [...a.nodes, ...b.nodes, ...a.edges, ...b.edges].map((x) => x.id)
    expect(new Set(allIds).size).toBe(allIds.length)

    const aIds = new Set(a.nodes.map((n) => n.id))
    const bIds = new Set(b.nodes.map((n) => n.id))
    for (const e of a.edges) {
      expect(aIds.has(e.from) && aIds.has(e.to)).toBe(true)
      expect(bIds.has(e.from) || bIds.has(e.to)).toBe(false)
    }
    for (const e of b.edges) {
      expect(bIds.has(e.from) && bIds.has(e.to)).toBe(true)
    }
  })
})
