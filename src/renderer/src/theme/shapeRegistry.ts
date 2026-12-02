import type { NodeType } from '../types/diagram'
import type { Pt } from '../utils/geom'

/**
 * 图形注册表（shapeRegistry）—— P0 地基的核心。
 *
 * 为什么需要它：画布、SVG 导出、PNG 导出、drawio 导出是四套独立的渲染代码。
 * 过去每加/改一个形状都要在四个地方各写一遍，改漏一处就会出现"屏幕上好好的、
 * 导出后变形"的漂移。这里把每个形状的【几何】与【文字排布】收敛成唯一事实来源，
 * 四处渲染器都从这里取参数，新增形状只需在这里登记一次。
 *
 * 说明：各渲染器仍各自负责产出具体元素（React 元素 / SVG 字符串 / mxCell 样式），
 * 因为这三者的输出形式差别很大；统一的是一切的数值与规则。
 */

/** 图形类别：决定用哪种基础元素绘制 */
export type ShapeKind =
  | 'rect' // 矩形（带圆角）
  | 'ellipse' // 椭圆
  | 'diamond' // 菱形
  | 'parallelogram' // 平行四边形（输入输出）
  | 'pentagon' // 五边形（异常）
  | 'stadium' // 胶囊（开始/结束）
  | 'table' // 表卡片（表头 + 字段行）
  | 'stickman' // UML 小人（角色）
  | 'boundary' // 虚线边界（系统）
  | 'none' // 无图形（纯文本节点）
  | 'hexagon' // 六边形（准备/循环）
  | 'cylinder' // 圆柱（数据库）
  | 'document' // 文档（底部波浪边）
  | 'manualInput' // 手动输入（顶边右倾）
  | 'subprocess' // 子流程（矩形 + 左右竖线）
  | 'connector' // 连接点（居中小圆）
  | 'swimlane' // 泳道（矩形 + 标题条；P2 水平/垂直两种朝向）
  | 'dfdProcess' // 数据流图：处理（矩形 + 顶部编号表头）
  | 'dataStore' // 数据流图：数据存储（矩形 + 左侧编号格）

export interface NodeShapeSpec {
  kind: ShapeKind
  /** 圆角半径（仅 rect 类有效） */
  radius: number
  /** 是否绘制投影（属性节点数量最多，省略投影换取帧率） */
  shadow: boolean
  /** 是否给该形状画"选中光晕"的椭圆轮廓（否则用矩形轮廓） */
  haloEllipse: boolean
}

/**
 * 每种节点类型的图形规格（唯一事实来源）。
 *
 * 键类型用 `string` 而不是 `NodeType`：P1 新增的 8 个图形节点类型
 * （subprocess / database / document / manualInput / preparation /
 * connector / annotation / swimlane）登记在 types/diagram.ts 的 NodeType 里，
 * 这里只负责给它们配几何；键放宽后增删图形不必再来改本文件的类型签名。
 */
export const SHAPE_SPECS: Record<string, NodeShapeSpec> = {
  entity: { kind: 'rect', radius: 8, shadow: true, haloEllipse: false },
  process: { kind: 'rect', radius: 8, shadow: true, haloEllipse: false },
  table: { kind: 'table', radius: 8, shadow: true, haloEllipse: false },
  start: { kind: 'stadium', radius: 0, shadow: true, haloEllipse: false },
  end: { kind: 'stadium', radius: 0, shadow: true, haloEllipse: false },
  attribute: { kind: 'ellipse', radius: 0, shadow: false, haloEllipse: true },
  usecase: { kind: 'ellipse', radius: 0, shadow: true, haloEllipse: true },
  relation: { kind: 'diamond', radius: 0, shadow: true, haloEllipse: false },
  decision: { kind: 'diamond', radius: 0, shadow: true, haloEllipse: false },
  io: { kind: 'parallelogram', radius: 0, shadow: true, haloEllipse: false },
  exception: { kind: 'pentagon', radius: 0, shadow: true, haloEllipse: false },
  role: { kind: 'stickman', radius: 0, shadow: false, haloEllipse: false },
  system: { kind: 'boundary', radius: 14, shadow: false, haloEllipse: false },
  text: { kind: 'none', radius: 0, shadow: false, haloEllipse: false },
  // P1 新增图形（流程图图形库 / 泳道 / 注释）
  subprocess: { kind: 'subprocess', radius: 8, shadow: true, haloEllipse: false },
  database: { kind: 'cylinder', radius: 0, shadow: true, haloEllipse: false },
  document: { kind: 'document', radius: 0, shadow: true, haloEllipse: false },
  manualInput: { kind: 'manualInput', radius: 0, shadow: true, haloEllipse: false },
  preparation: { kind: 'hexagon', radius: 0, shadow: true, haloEllipse: false },
  connector: { kind: 'connector', radius: 0, shadow: false, haloEllipse: true },
  // 注释是"只有文字、没有图形"的节点，与纯文本节点同一种画法。
  // 不能给它 rect：主题色是 fill/stroke 都是 none，会得到一个"看不见但确实存在"
  // 的矩形 —— 命中框、导出物里都多出一个元素，将来改主题色时还会突然显形。
  annotation: { kind: 'none', radius: 0, shadow: false, haloEllipse: false },
  swimlane: { kind: 'boundary', radius: 8, shadow: false, haloEllipse: false },
  // P2：水平/垂直泳道。用同一种画法（矩形 + 标题条），朝向由类型决定，
  // 这样画布、SVG、drawio 三处只认 swimlaneParts 一份几何。
  swimlaneH: { kind: 'swimlane', radius: 6, shadow: false, haloEllipse: false },
  swimlaneV: { kind: 'swimlane', radius: 6, shadow: false, haloEllipse: false },
  // 数据流图（DFD）。圆角刻意很小：教材里的处理/数据存储基本是方框，
  // 大圆角会让它看起来像业务流程图，和"标准数据流图"对不上。
  external: { kind: 'rect', radius: 2, shadow: true, haloEllipse: false },
  dfdProcess: { kind: 'dfdProcess', radius: 2, shadow: true, haloEllipse: false },
  dataStore: { kind: 'dataStore', radius: 0, shadow: false, haloEllipse: false }
}

const FALLBACK: NodeShapeSpec = { kind: 'rect', radius: 6, shadow: true, haloEllipse: false }

export function shapeSpec(type: NodeType): NodeShapeSpec {
  return SHAPE_SPECS[type] ?? FALLBACK
}

/** 圆角半径（保持旧 API 兼容） */
export function cornerRadius(type: NodeType): number {
  return shapeSpec(type).radius
}

/** 是否使用投影（保持旧 API 兼容） */
export function useShadow(type: NodeType): boolean {
  return shapeSpec(type).shadow
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** 菱形顶点（上、右、下、左） */
export function diamondPoints(b: Box): Pt[] {
  return [
    { x: b.x + b.w / 2, y: b.y },
    { x: b.x + b.w, y: b.y + b.h / 2 },
    { x: b.x + b.w / 2, y: b.y + b.h },
    { x: b.x, y: b.y + b.h / 2 }
  ]
}

/** 平行四边形顶点（向右倾斜） */
export function parallelogramPoints(b: Box, skew = Math.min(b.w * 0.2, 16)): Pt[] {
  return [
    { x: b.x + skew, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x + b.w - skew, y: b.y + b.h },
    { x: b.x, y: b.y + b.h }
  ]
}

/** 五边形顶点（左上角切角，用于异常） */
export function pentagonPoints(b: Box, cut = Math.min(b.w * 0.15, 12)): Pt[] {
  const cutY = Math.min(b.h * 0.3, 18)
  return [
    { x: b.x + cut, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x + b.w, y: b.y + b.h },
    { x: b.x, y: b.y + b.h },
    { x: b.x, y: b.y + cutY }
  ]
}

/** 六边形顶点：五边形左右各切一角（准备/循环）。cut 默认 min(w*0.15, 18) */
export function hexagonPoints(b: Box, cut = Math.min(b.w * 0.15, 18)): Pt[] {
  return [
    { x: b.x + cut, y: b.y },
    { x: b.x + b.w - cut, y: b.y },
    { x: b.x + b.w, y: b.y + b.h / 2 },
    { x: b.x + b.w - cut, y: b.y + b.h },
    { x: b.x + cut, y: b.y + b.h },
    { x: b.x, y: b.y + b.h / 2 }
  ]
}

/**
 * 数据库圆柱：顶部椭圆 + 侧壁 + 底部弧。
 *
 * 返回 SVG path 的 d —— 画布与四处导出共用同一份 d，
 * 免得"屏幕上好好的、导出后弧形不一样"。
 */
export function cylinderPath(b: Box): string {
  const { x, y, w, h } = b
  const ry = Math.min(h * 0.16, 14)
  if (ry <= 0 || h <= 0) {
    // 退化（h=0 或极端扁）：当普通矩形画，避免弧线命令出现 NaN
    return `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`
  }
  // 前半段是外轮廓（顶弧 + 右侧壁 + 底弧）；后半段单独补顶部椭圆的下半弧，
  // 让"顶盖"看起来是个完整的椭圆而不是一条边。
  return (
    `M ${x} ${y + ry} A ${w / 2} ${ry} 0 0 1 ${x + w} ${y + ry} ` +
    `L ${x + w} ${y + h - ry} A ${w / 2} ${ry} 0 0 1 ${x} ${y + h - ry} Z ` +
    `M ${x} ${y + ry} A ${w / 2} ${ry} 0 0 0 ${x + w} ${y + ry}`
  )
}

/** 文档：矩形 + 底部波浪边 */
export function documentPath(b: Box): string {
  const { x, y, w, h } = b
  const wave = Math.min(h * 0.18, 14)
  return (
    `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h - wave} ` +
    `C ${x + w * 0.75} ${y + h + wave * 0.5} ${x + w * 0.25} ${y + h - wave * 1.6} ${x} ${y + h - wave} Z`
  )
}

/** 手动输入：顶边右倾（左上低、右上高）。skew 默认 min(w*0.18, 18) */
export function manualInputPoints(b: Box, skew = Math.min(b.w * 0.18, 18)): Pt[] {
  return [
    { x: b.x, y: b.y + skew },
    { x: b.x + b.w, y: b.y },
    { x: b.x + b.w, y: b.y + b.h },
    { x: b.x, y: b.y + b.h }
  ]
}

/**
 * 子流程：矩形加上左右两条竖线。
 *
 * 只返回两条竖线的 x —— 渲染方自己画 rect + 2 条 line，
 * 因为画布画的是 React 元素、导出画的是 SVG 字符串，元素类型没法共用。
 */
export function subprocessBars(b: Box): { leftX: number; rightX: number } {
  const inset = Math.min(b.w * 0.12, 14)
  return { leftX: b.x + inset, rightX: b.x + b.w - inset }
}

/** 连接点：居中小圆（流程图里跨页续接用） */
export function connectorCircle(b: Box): { cx: number; cy: number; r: number } {
  return {
    cx: b.x + b.w / 2,
    cy: b.y + b.h / 2,
    r: Math.max(4, Math.min(b.w, b.h) / 2)
  }
}

/** 泳道朝向：h = 流程横向走（标题条在左），v = 流程纵向走（标题条在上） */
export type SwimlaneOrientation = 'h' | 'v'

export function swimlaneOrientation(type: NodeType | string): SwimlaneOrientation {
  return type === 'swimlaneV' ? 'v' : 'h'
}

/**
 * 泳道标题条的固定尺寸。
 *
 * 刻意用常量而不是"按比例算"：drawio 的泳道样式只认一个 startSize（固定像素），
 * 按比例算的话同一条泳道在画布上和导出到 draw.io 之后标题条宽度会不一样。
 */
export const SWIMLANE_HEADER_W = 44
export const SWIMLANE_HEADER_H = 38

/**
 * 泳道几何：把整个矩形切成"标题条 + 内容区"两块。
 *
 * 画布、SVG 导出、drawio 导出都从这里取，避免出现"屏幕上标题条 44 宽、
 * 导出后变成别的数"这类漂移（v0.8 之前每加一个形状都要在四处各写一遍，就是这么漂的）。
 */
export function swimlaneParts(b: Box, orientation: SwimlaneOrientation): { header: Box; body: Box } {
  if (orientation === 'v') {
    const h = Math.min(SWIMLANE_HEADER_H, Math.max(0, b.h))
    return {
      header: { x: b.x, y: b.y, w: b.w, h },
      body: { x: b.x, y: b.y + h, w: b.w, h: Math.max(0, b.h - h) }
    }
  }
  const w = Math.min(SWIMLANE_HEADER_W, Math.max(0, b.w))
  return {
    header: { x: b.x, y: b.y, w, h: b.h },
    body: { x: b.x + w, y: b.y, w: Math.max(0, b.w - w), h: b.h }
  }
}

export function pointsToString(pts: Pt[]): string {
  return pts.map((p) => `${p.x},${p.y}`).join(' ')
}

/** 小人（角色）的部件几何，画布与导出共用，避免两边比例不一致 */
export interface StickmanParts {
  headCx: number
  headCy: number
  headR: number
  bodyTop: number
  bodyBottom: number
  armY: number
  legLeftX: number
  legRightX: number
  bottomY: number
}

export function stickmanParts(b: Box): StickmanParts {
  const headR = Math.min(b.w, b.h) * 0.16
  const headCy = b.y + headR + 2
  return {
    headCx: b.x + b.w / 2,
    headCy,
    headR,
    bodyTop: headCy + headR + 2,
    bodyBottom: b.y + b.h * 0.62,
    armY: b.y + b.h * 0.42,
    legLeftX: b.x + b.w * 0.24,
    legRightX: b.x + b.w * 0.76,
    bottomY: b.y + b.h
  }
}

/** ERD 表格的布局常量（画布与导出必须一致） */
export interface TableLayout {
  headerH: number
  rowH: number
  chipW: number
  chipH: number
  /** 表格整体高度：表头 + 字段行 + 底部内边距 */
  totalH: (fieldCount: number, rowH: number) => number
}

export const TABLE_HEADER_H = 28
export const TABLE_PAD_BOTTOM = 8

export function tableHeight(fieldCount: number, rowH: number): number {
  return TABLE_HEADER_H + fieldCount * rowH + TABLE_PAD_BOTTOM
}

/**
 * 数据流图（DFD）图元的固定几何。
 *
 * 画布与 SVG/drawio 三处共用这几个数：表头高度、数据存储左侧编号格宽度。
 * 以前这类"差 2px"的常量最容易各写各的，导出后表头就比屏幕上粗一圈。
 */
export const DFD_HEADER_H = 22
/** 数据存储左侧编号格（D1 / D2）的宽度 */
export const DATA_STORE_CODE_W = 40

/** 数据存储的分区：左侧编号格 + 右侧名称区 */
export function dataStoreParts(b: Box): { code: Box; body: Box } {
  return {
    code: { x: b.x, y: b.y, w: DATA_STORE_CODE_W, h: b.h },
    body: { x: b.x + DATA_STORE_CODE_W, y: b.y, w: Math.max(1, b.w - DATA_STORE_CODE_W), h: b.h }
  }
}

/**
 * 文字在形状内的排布。
 * 返回居中坐标与可用宽度；各渲染器据此换行/定位，保证四处一致。
 */
export interface LabelLayout {
  /** 文字中心 */
  cx: number
  cy: number
  /** 可换行宽度 */
  maxWidth: number
  /** 锚点：middle=居中，start=左上（系统标题、文本节点） */
  anchor: 'middle' | 'start'
  /** 文字在形状内的起始偏移（anchor=start 时是左上角） */
  startX: number
  startY: number
}

export function labelLayout(type: NodeType, b: Box, fontSize: number): LabelLayout {
  void fontSize
  const spec = shapeSpec(type)
  const cx = b.x + b.w / 2
  const cy = b.y + b.h / 2
  switch (spec.kind) {
    case 'ellipse':
      // 椭圆是内接的，文字可用宽度要按内接矩形算，否则长文字会压到弧线上
      return {
        cx,
        cy,
        maxWidth: Math.max(1, b.w * Math.SQRT2 - 12),
        anchor: 'middle',
        startX: cx,
        startY: cy
      }
    case 'diamond':
    case 'pentagon':
    case 'parallelogram':
      // 这几种形状的中部最宽，但上下收窄：可用宽度按内接矩形收一点
      return {
        cx,
        cy,
        maxWidth: Math.max(1, b.w * 0.66),
        anchor: 'middle',
        startX: cx,
        startY: cy
      }
    case 'stickman':
      // 角色名画在图形下方
      return {
        cx,
        cy: b.y + b.h + 14,
        maxWidth: Math.max(1, b.w + 40),
        anchor: 'middle',
        startX: cx,
        startY: b.y + b.h + 14
      }
    case 'connector':
      // 连接点是个很小的圆，文字放不进圆里，只能挂在下方（与角色名同一处理）
      return {
        cx,
        cy: b.y + b.h + 14,
        maxWidth: Math.max(1, b.w + 60),
        anchor: 'middle',
        startX: cx,
        startY: b.y + b.h + 14
      }
    case 'cylinder':
      // 圆柱上下两头是弧，"可读带"在中间偏下一点，避开顶盖椭圆
      return {
        cx,
        cy: b.y + b.h / 2 + Math.min(b.h * 0.05, 6),
        maxWidth: Math.max(1, b.w - 24),
        anchor: 'middle',
        startX: cx,
        startY: b.y + b.h / 2
      }
    case 'document':
      // 文档底部是波浪边，可用宽度收一点、中心略上移
      return {
        cx,
        cy,
        maxWidth: Math.max(1, b.w - 24),
        anchor: 'middle',
        startX: cx,
        startY: cy
      }
    case 'hexagon':
    case 'manualInput':
      // 左右切角 / 顶边右倾：中部最宽，按内接矩形收
      return {
        cx,
        cy,
        maxWidth: Math.max(1, b.w * 0.62),
        anchor: 'middle',
        startX: cx,
        startY: cy
      }
    case 'subprocess':
      // 左右两条竖线占掉了内侧，可用宽度按 0.72 算
      return {
        cx,
        cy,
        maxWidth: Math.max(1, b.w * 0.72),
        anchor: 'middle',
        startX: cx,
        startY: cy
      }
    case 'boundary':
      // 系统标题贴左上角
      return {
        cx: b.x + 12,
        cy: b.y + 18,
        maxWidth: Math.max(1, b.w - 24),
        anchor: 'start',
        startX: b.x + 12,
        startY: b.y + 18
      }
    case 'swimlane': {
      // 泳道标题写在标题条正中：水平泳道是左侧窄条（文字会折行），垂直泳道是顶部横条
      const header = swimlaneParts(b, swimlaneOrientation(type)).header
      const cx = header.x + header.w / 2
      const cy = header.y + header.h / 2
      return {
        cx,
        cy,
        maxWidth: Math.max(12, header.w - 8),
        anchor: 'middle',
        startX: cx,
        startY: cy
      }
    }
    case 'none':
      return {
        cx: b.x,
        cy: b.y + 14,
        maxWidth: 400,
        anchor: 'start',
        startX: b.x,
        startY: b.y + 14
      }
    case 'dfdProcess':
      // 处理名写在编号表头下方的正文区（表头只放编号）
      return {
        cx,
        cy: b.y + DFD_HEADER_H + (b.h - DFD_HEADER_H) / 2,
        maxWidth: Math.max(1, b.w - 16),
        anchor: 'middle',
        startX: cx,
        startY: b.y + DFD_HEADER_H + (b.h - DFD_HEADER_H) / 2
      }
    case 'dataStore': {
      // 数据存储：左侧 D1 格留给编号，名称写在右侧
      const body = dataStoreParts(b).body
      return {
        cx: body.x + body.w / 2,
        cy,
        maxWidth: Math.max(1, body.w - 16),
        anchor: 'middle',
        startX: body.x + body.w / 2,
        startY: cy
      }
    }
    default:
      return {
        cx,
        cy,
        maxWidth: Math.max(1, b.w - 16),
        anchor: 'middle',
        startX: cx,
        startY: cy
      }
  }
}

/** 该形状的文字是否需要基线补偿（居中文本用 0.35em，左上角锚点不需要） */
export function needsBaselineShift(type: NodeType): boolean {
  return labelLayout(type, { x: 0, y: 0, w: 100, h: 50 }, 13).anchor === 'middle'
}

/**
 * 文字是否画在节点矩形【之外】。
 *
 * 角色的名字画在小人下方（y + h + 14），连接点的名字挂在圆下方，
 * 系统标题虽在框内但贴着左上角。这些文字在"按节点矩形做命中判定"时会被漏掉 ——
 * 用户双击角色名以为在改角色，实际点到了矩形外的空白，于是又新建了一个节点。
 */
export function labelOutsideBox(type: NodeType): boolean {
  const kind = shapeSpec(type).kind
  return kind === 'stickman' || kind === 'connector'
}

/**
 * 节点的"可点击范围"（世界坐标矩形），包含画在矩形外的文字。
 *
 * 命中判定统一走这里，画布与测试不会各算一套。
 */
export function nodeHitBox(node: { type: NodeType; x: number; y: number; w: number; h: number; label: string }, fontSize = 13): Box {
  const box: Box = { x: node.x, y: node.y, w: node.w, h: node.h }
  if (!labelOutsideBox(node.type)) return box
  // 角色名画在下方：按字体大小估一行文字的高度与宽度，并入可点击范围
  const lay = labelLayout(node.type, box, fontSize)
  const textW = Math.max(node.w, node.label.length * fontSize)
  const pad = 4
  const left = Math.min(box.x, lay.cx - textW / 2 - pad)
  const top = box.y
  const right = Math.max(box.x + box.w, lay.cx + textW / 2 + pad)
  const bottom = Math.max(box.y + box.h, lay.cy + fontSize * 0.8 + pad)
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** 属性节点的文字比正文小一号 */
export function labelFontDelta(type: NodeType): number {
  return type === 'attribute' ? -1 : 0
}

/** 文本换行宽度（画布与导出共用） */
export function labelMaxWidth(type: NodeType, b: Box): number {
  return labelLayout(type, b, 13).maxWidth
}
