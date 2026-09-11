/**
 * 版面缺陷检测（开发期工具）。
 *
 * 把"好不好看"拆成可测量、可回归的硬指标：
 *  1. 文字溢出节点（含 ERD 字段名与右侧类型打架）
 *  2. 连线穿过节点（正交折线穿堂而过是最刺眼的缺陷）
 *  3. 连线标签压住节点
 *  4. 连线标签互相重叠
 *  5. 兄弟节点间距是否均匀（树形图对齐观感）
 *  6. 内容包围盒利用率（四周留白是否过多）
 *  7. 灰度对比（黑白打印时能否分辨层级）
 *
 * 直接在 SVG 文本上做几何分析，与画布渲染的是同一套坐标，因此结论对导出同样成立。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, type Diagram, type DiagramSettings, type Node } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateErSingle } from '../src/renderer/src/generators/erSingleGenerator'
import { generateErd } from '../src/renderer/src/generators/erdGenerator'
import { generateStructure } from '../src/renderer/src/generators/structureGenerator'
import { generateUsecase } from '../src/renderer/src/generators/usecaseGenerator'
import { generateFlowchart } from '../src/renderer/src/generators/flowchartGenerator'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'
import { EDGE_COLOR, nodeTheme } from '../src/renderer/src/theme/theme'
import { edgePath, edgeRouteFor, placeEdgeLabels, autoDirection } from '../src/renderer/src/utils/geom'
import { estimateTextWidth, wrapTextByWidth } from '../src/renderer/src/utils/text'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const OUT = join(process.cwd(), '.review')

const SQL = `
CREATE TABLE users (
  id int NOT NULL AUTO_INCREMENT,
  username varchar(50) NOT NULL,
  password varchar(100) NOT NULL,
  phone varchar(20),
  role_id int NOT NULL,
  create_time datetime,
  PRIMARY KEY (id),
  CONSTRAINT fk_user_role FOREIGN KEY (role_id) REFERENCES roles(id)
) COMMENT='用户表';

CREATE TABLE roles (
  id int NOT NULL,
  role_name varchar(30) NOT NULL,
  remark varchar(200),
  PRIMARY KEY (id)
) COMMENT='角色表';

CREATE TABLE categories (
  id int NOT NULL,
  category_name varchar(50) NOT NULL,
  parent_id int,
  PRIMARY KEY (id)
) COMMENT='商品分类表';

CREATE TABLE goods (
  id int NOT NULL,
  goods_name varchar(100) NOT NULL,
  price decimal(10,2) NOT NULL,
  stock int,
  category_id int NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_goods_cat FOREIGN KEY (category_id) REFERENCES categories(id)
) COMMENT='商品表';

CREATE TABLE orders (
  id int NOT NULL,
  order_no varchar(32) NOT NULL,
  user_id int NOT NULL,
  total_amount decimal(10,2),
  status tinyint,
  create_time datetime,
  PRIMARY KEY (id),
  CONSTRAINT fk_order_user FOREIGN KEY (user_id) REFERENCES users(id)
) COMMENT='订单表';

CREATE TABLE order_items (
  id int NOT NULL,
  order_id int NOT NULL,
  goods_id int NOT NULL,
  quantity int NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_item_order FOREIGN KEY (order_id) REFERENCES orders(id),
  CONSTRAINT fk_item_goods FOREIGN KEY (goods_id) REFERENCES goods(id)
) COMMENT='订单明细表';

CREATE TABLE addresses (
  id int NOT NULL,
  user_id int NOT NULL,
  receiver varchar(30),
  detail varchar(200),
  PRIMARY KEY (id),
  CONSTRAINT fk_addr_user FOREIGN KEY (user_id) REFERENCES users(id)
) COMMENT='收货地址表';

CREATE TABLE payments (
  id int NOT NULL,
  order_id int NOT NULL,
  pay_type tinyint,
  pay_time datetime,
  PRIMARY KEY (id),
  CONSTRAINT fk_pay_order FOREIGN KEY (order_id) REFERENCES orders(id)
) COMMENT='支付记录表';
`

const REL = `
一个用户拥有多个订单
一个订单包含多个商品
一个用户对应一个角色
一个商品属于一个分类
一个订单对应一条支付记录
一个用户拥有多个收货地址
`

const STRUCTURE = `
在线购物系统
    用户管理
        用户注册
        用户登录
        个人信息维护
        修改密码
    商品管理
        商品发布
        商品分类管理
        库存管理
    订单管理
        订单查询
        订单取消
        退款处理
    系统管理
        角色权限管理
        数据备份
        操作日志
`

const USECASE = `
普通用户
    浏览商品
    加入购物车
    提交订单
    在线支付
    查看订单<i>
管理员
    登录后台
    商品管理
    订单管理
    用户管理
    数据统计<e>
`

const FLOWCHART = `
开始下单
选择商品
提交订单
库存是否充足？
    是-1
        生成订单
        跳转支付
        支付是否成功？
            是-1
                更新订单状态
                结束
            否-1
                取消订单
                结束
    否-1
        提示库存不足
        结束
`

/** ---------------- 几何工具 ---------------- */

export function intersect(a: Rect, b: Rect, pad = 0): boolean {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y
}

export function overlapArea(a: Rect, b: Rect): number {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return ox > 0 && oy > 0 ? ox * oy : 0
}

function pointInRect(p: { x: number; y: number }, r: Rect, pad = 0): boolean {
  return p.x > r.x - pad && p.x < r.x + r.w + pad && p.y > r.y - pad && p.y < r.y + r.h + pad
}

/** Liang–Barsky：线段与矩形是否相交，返回进入参数 t（0..1）或 null */
function segRectT(a: { x: number; y: number }, b: { x: number; y: number }, r: Rect, pad = 0): number | null {
  const x0 = r.x - pad
  const y0 = r.y - pad
  const x1 = r.x + r.w + pad
  const y1 = r.y + r.h + pad
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0
    const t = q / p
    if (p < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
    return true
  }
  if (!clip(-dx, a.x - x0)) return null
  if (!clip(dx, x1 - a.x)) return null
  if (!clip(-dy, a.y - y0)) return null
  if (!clip(dy, y1 - a.y)) return null
  return t0
}

/** 折线穿过的矩形总长度（像素） */
function pathThroughRect(pts: Array<{ x: number; y: number }>, r: Rect, pad = 0): number {
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const segLen = Math.hypot(b.x - a.x, b.y - a.y)
    if (segLen < 1e-9) continue
    const t0 = segRectT(a, b, r, pad)
    if (t0 === null) continue
    // 进入点之后在矩形内的长度：用采样近似即可（正交折线足够）
    const inside = pointInRect({ x: a.x + (b.x - a.x) * Math.min(1, t0 + 1e-4), y: a.y + (b.y - a.y) * Math.min(1, t0 + 1e-4) }, r, pad)
    if (!inside) continue
    let L = 0
    const STEPS = 24
    for (let s = 0; s < STEPS; s++) {
      const p = { x: a.x + (b.x - a.x) * ((s + 0.5) / STEPS), y: a.y + (b.y - a.y) * ((s + 0.5) / STEPS) }
      if (pointInRect(p, r, pad)) L += segLen / STEPS
    }
    total += L
  }
  return total
}

/** 文本按字号折算成的矩形（画布渲染用 text-anchor=middle 居中于节点） */
export function textRect(node: Node, s: DiagramSettings): Rect {
  const size = node.type === 'attribute' ? s.fontSize - 1 : s.fontSize
  const avail = node.type === 'attribute' ? Math.max(1, node.w - 12) : Math.max(1, node.w - 16)
  const lines = wrapTextByWidth(node.label, avail, size)
  const w = Math.max(1, ...lines.map((l) => estimateTextWidth(l, size)))
  const h = lines.length * size * 1.25
  return { x: node.x + node.w / 2 - w / 2, y: node.y + node.h / 2 - h / 2, w, h }
}
void textRect
void wrapTextByWidth
void estimateTextWidth

/** 相对亮度 → 灰度（用于黑白打印观感判断） */
function luma(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return 1
  const v = parseInt(m[1], 16)
  const r = (v >> 16) & 255
  const g = (v >> 8) & 255
  const b = v & 255
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

export interface Defect {
  kind: string
  detail: string
  severity: number
}

export interface Report {
  name: string
  metrics: Record<string, number | string>
  defects: Defect[]
}

/** 主要检测入口：对一个 Diagram 做全套版面体检 */
export function audit(name: string, d: Diagram): Report {
  const s = d.settings
  const defects: Defect[] = []
  const byId = new Map(d.nodes.map((n) => [n.id, n]))
  const isDeco = (n: Node): boolean => n.type === 'text' || n.type === 'system'
  const solid = d.nodes.filter((n) => !isDeco(n))
  // 与画布/导出保持同一套避障策略（E-R 图不避让属性椭圆）
  const obstacles =
    d.kind === 'erTotal' || d.kind === 'erSingle' ? d.nodes.filter((n) => n.type !== 'attribute') : d.nodes

  // 1) 文字溢出节点
  for (const n of solid) {
    if (n.type === 'role' || n.type === 'table') continue
    const size = n.type === 'attribute' ? s.fontSize - 1 : s.fontSize
    const avail = n.type === 'attribute' ? n.w - 12 : n.w - 16
    const lines = wrapTextByWidth(n.label, avail, size)
    const worst = Math.max(...lines.map((l) => estimateTextWidth(l, size)))
    if (worst > avail + 1) {
      defects.push({ kind: '文字溢出', detail: `${n.label.replace(/\n/g, '/')} 超出 ${Math.round(worst - avail)}px`, severity: 3 })
    }
    const textH = lines.length * size * 1.25
    if (!['table', 'system', 'text'].includes(n.type) && textH > n.h - 4) {
      defects.push({ kind: '文字超出行高', detail: `${n.label.replace(/\n/g, '/')} 需 ${Math.round(textH)}px / 节点 ${n.h}px`, severity: 3 })
    }
  }

  // 2) 连线穿过节点 / 3) 标签压住节点
  for (const e of d.edges) {
    const from = byId.get(e.from)
    const to = byId.get(e.to)
    if (!from || !to) continue
    const pts = edgeRouteFor(e, from, to, obstacles)
    for (const n of solid) {
      if (n.id === e.from || n.id === e.to) continue
      // E-R 图里属性不参与判定（Chen 氏画法允许实体→属性的线跨过兄弟属性）
      if (obstacles !== d.nodes && n.type === 'attribute') continue
      const r: Rect = { x: n.x, y: n.y, w: n.w, h: n.h }
      // 连线端点锚在形状边界上，进出时贴着源/目标边界，此处用 2px 容差排除擦边
      const through = pathThroughRect(pts, r, -2)
      if (through > 6) {
        defects.push({
          kind: '连线穿节点',
          detail: `${from.label.split('\n')[0]}→${to.label.split('\n')[0]} 穿过 ${n.label.split('\n')[0]} ${Math.round(through)}px`,
          severity: 5
        })
      }
    }
  }

  // 3) 标签压住节点 —— 与画布/导出共用 placeEdgeLabels 的落点
  const labelItems = d.edges
    .map((e) => {
      const from = byId.get(e.from)
      const to = byId.get(e.to)
      const label = e.cardinality ?? e.label ?? e.branch
      if (!from || !to || !label) return null
      return { id: e.id, label, pts: edgeRouteFor(e, from, to, obstacles), from, to }
    })
    .filter((x): x is { id: string; label: string; pts: ReturnType<typeof edgeRouteFor>; from: Node; to: Node } => x !== null)
  const boxes = placeEdgeLabels(labelItems, d.nodes, s)
  for (const it of labelItems) {
    const box = boxes.get(it.id)
    if (!box) continue
    const pill: Rect = { x: box.x - box.w / 2, y: box.y - box.h / 2, w: box.w, h: box.h }
    for (const n of solid) {
      let r: Rect = { x: n.x, y: n.y, w: n.w, h: n.h }
      if (n.type === 'attribute' || n.type === 'usecase') {
        const k = Math.SQRT1_2
        r = { x: n.x + n.w / 2 - (n.w / 2) * k, y: n.y + n.h / 2 - (n.h / 2) * k, w: n.w * k, h: n.h * k }
      }
      if (overlapArea(pill, r) > 2) {
        defects.push({ kind: '标签压节点', detail: `标签「${it.label}」压住 ${n.label.split('\n')[0]}`, severity: 4 })
      }
    }
  }

  // 4) 标签互相重叠
  const boxesArr = [...boxes.entries()]
  for (let i = 0; i < boxesArr.length; i++) {
    for (let j = i + 1; j < boxesArr.length; j++) {
      const a = boxesArr[i][1]
      const b = boxesArr[j][1]
      const A: Rect = { x: a.x - a.w / 2, y: a.y - a.h / 2, w: a.w, h: a.h }
      const B: Rect = { x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h }
      if (overlapArea(A, B) > 4) {
        defects.push({ kind: '标签重叠', detail: `「${a.x.toFixed(0)},${a.y.toFixed(0)}」与「${b.x.toFixed(0)},${b.y.toFixed(0)}」重叠`, severity: 3 })
      }
    }
  }
  void edgePath
  void autoDirection

  // 5) 兄弟间距均匀性
  //    注：这里刻意不做"按包围盒比较间隔"的检查 —— 直接子节点的子树宽度本来就不同，
  //    用包围盒算出来的间隔必然不等，那是误报而非缺陷。
  //    "同父兄弟之间是否等距"由 tests/layoutRegression.test.ts 用真实坐标断言。

  // 6) 节点重叠
  let overlaps = 0
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i]
      const b = solid[j]
      const A: Rect = { x: a.x, y: a.y, w: a.w, h: a.h }
      const B: Rect = { x: b.x, y: b.y, w: b.w, h: b.h }
      if (overlapArea(A, B) > 1) {
        overlaps++
        defects.push({
          kind: '节点重叠',
          detail: `${a.label.split('\n')[0]} ∩ ${b.label.split('\n')[0]} = ${Math.round(overlapArea(A, B))}px²`,
          severity: 5
        })
      }
    }
  }

  // 7) 内容包围盒利用率
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of d.nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + n.w)
    maxY = Math.max(maxY, n.y + n.h)
  }
  if (!Number.isFinite(minX)) {
    minX = 0
    minY = 0
    maxX = 1
    maxY = 1
  }
  const bboxArea = Math.max(1, (maxX - minX) * (maxY - minY))
  const nodeArea = solid.reduce((sum, n) => sum + n.w * n.h, 0)
  const utilization = (nodeArea / bboxArea) * 100
  const w = maxX - minX
  const h = maxY - minY
  const aspect = w / Math.max(1, h)

  // 8) 最小间距（节点之间最近距离，过小显得挤）
  let minGap = Infinity
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i]
      const b = solid[j]
      const dx = Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)))
      const dy = Math.max(0, Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)))
      if (dx === 0 && dy === 0) continue
      minGap = Math.min(minGap, Math.hypot(dx, dy))
    }
  }
  if (Number.isFinite(minGap) && minGap < 8) {
    defects.push({ kind: '间距过小', detail: `最近节点间距仅 ${minGap.toFixed(1)}px`, severity: 2 })
  }

  // 9) 黑白打印对比：填充灰度与描边灰度差（直接读主题表，不去正则扒 SVG——
  //    扒 SVG 会命中 defs/marker/斑马纹里的 fill，得到完全错误的结论）
  const mono: string[] = []
  const typesInUse = [...new Set(solid.map((n) => n.type))]
  for (const t of typesInUse) {
    if (t === 'table' || t === 'system' || t === 'text' || t === 'role') continue
    const th = nodeTheme(t)
    const dl = Math.abs(luma(th.fill) - luma(th.stroke))
    if (dl < 0.18) mono.push(`${t}(Δ${dl.toFixed(2)})`)
  }
  if (mono.length) {
    defects.push({ kind: '打印对比不足', detail: mono.join(' '), severity: 2 })
  }

  // 10) 连线灰度：论文常黑白打印，连线太浅会"断线"
  const edgeLuma = luma(EDGE_COLOR)
  if (edgeLuma > 0.62) {
    defects.push({ kind: '连线过浅', detail: `连线灰度 ${edgeLuma.toFixed(2)}（黑白打印易丢失）`, severity: 2 })
  }

  return {
    name,
    metrics: {
      节点: d.nodes.length,
      边: d.edges.length,
      画布: `${Math.round(w)}×${Math.round(h)}`,
      长宽比: Math.round(aspect * 100) / 100,
      利用率: `${utilization.toFixed(1)}%`,
      最近间距: Number.isFinite(minGap) ? Math.round(minGap) : -1,
      重叠: overlaps
    },
    defects
  }
}

export function fixtures(): Array<[string, Diagram]> {
  const { tables } = parseSql(SQL)
  const rel = mergeRelationships(tables, REL, { autoInfer: true })
  const S = DEFAULT_SETTINGS
  return [
    ['1-er-total', generateErTotal({ tables, relationships: rel.relationships, settings: S })],
    ['2-er-single', generateErSingle({ tables, relationships: rel.relationships, settings: S, tableName: 'orders' })],
    ['3-erd', generateErd({ tables, relationships: rel.relationships, settings: S })],
    ['4-structure', generateStructure({ text: STRUCTURE, settings: S })],
    ['5-usecase', generateUsecase({ text: USECASE, settings: S, roleMode: 'multi', systemTitle: '在线购物系统' })],
    ['6-flowchart', generateFlowchart({ text: FLOWCHART, settings: S })]
  ]
}

export function runAudit(): Report[] {
  mkdirSync(OUT, { recursive: true })
  const reports: Report[] = []
  for (const [name, d] of fixtures()) {
    writeFileSync(join(OUT, `${name}.svg`), diagramToSvg(d), 'utf8')
    reports.push(audit(name, d))
  }
  const text = reports
    .map((r) => {
      const m = Object.entries(r.metrics)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')
      const ds = r.defects.length
        ? r.defects.map((x) => `    [${x.severity}] ${x.kind}: ${x.detail}`).join('\n')
        : '    （无）'
      return `${r.name}\n  ${m}\n  缺陷 ${r.defects.length} 项:\n${ds}`
    })
    .join('\n\n')
  writeFileSync(join(OUT, 'defects.txt'), text, 'utf8')
  return reports
}
