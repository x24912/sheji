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

export interface NodeShapeSpec {
  kind: ShapeKind
  /** 圆角半径（仅 rect 类有效） */
  radius: number
  /** 是否绘制投影（属性节点数量最多，省略投影换取帧率） */
  shadow: boolean
  /** 是否给该形状画"选中光晕"的椭圆轮廓（否则用矩形轮廓） */
  haloEllipse: boolean
}

/** 每种节点类型的图形规格（唯一事实来源） */
export const SHAPE_SPECS: Record<NodeType, NodeShapeSpec> = {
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
  text: { kind: 'none', radius: 0, shadow: false, haloEllipse: false }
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
    case 'none':
      return {
        cx: b.x,
        cy: b.y + 14,
        maxWidth: 400,
        anchor: 'start',
        startX: b.x,
        startY: b.y + 14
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
 * 角色的名字画在小人下方（y + h + 14），系统标题虽在框内但贴着左上角。
 * 这些文字在"按节点矩形做命中判定"时会被漏掉 —— 用户双击角色名以为在改角色，
 * 实际点到了矩形外的空白，于是又新建了一个节点。
 */
export function labelOutsideBox(type: NodeType): boolean {
  return shapeSpec(type).kind === 'stickman'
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
