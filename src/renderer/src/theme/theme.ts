import type { NodeType } from '../types/diagram'

/**
 * 统一配色与视觉常量。
 *
 * 设计原则（面向论文插图）：
 * - 中等饱和度、明度较高的填充 + 稍深的同色系描边，黑白打印时仍有层次；
 * - 同一类型在所有图（E-R / ERD / 结构图 / 用例图 / 流程图）和导出中颜色一致；
 * - 文字统一深灰蓝（#1f2937），避免纯黑过于生硬。
 *
 * 形状的几何信息（圆角、投影、菱形/多边形顶点、文字排布…）统一放在
 * theme/shapeRegistry.ts，这里只管颜色。历史上这些几何常量散落在本文件与
 * 各个渲染器里，改一处漏一处就会造成"屏幕好好的、导出变形"。
 */
export interface NodeTheme {
  /** 形状填充色 */
  fill: string
  /** 形状描边色（同类深色） */
  stroke: string
  /** ERD 表头渐变的起始色（仅 table 使用） */
  accent: string
  /** 表头渐变结束色 */
  accentTo: string
}

const T = (fill: string, stroke: string, accent = stroke, accentTo = stroke): NodeTheme => ({
  fill,
  stroke,
  accent,
  accentTo
})

export const NODE_THEMES: Record<string, NodeTheme> = {
  entity: T('#e8f1ff', '#2f6feb', '#3b82f6', '#2f6feb'),
  attribute: T('#fff7e8', '#d68b1f'),
  relation: T('#e8f7ef', '#2b9a63'),
  table: T('#ffffff', '#4c6ef5', '#5b7cfa', '#3b5bdb'),
  role: T('#e8f1ff', '#2f6feb'),
  usecase: T('#e8f7ef', '#2b9a63'),
  system: T('#f8fafc', '#94a3b8'),
  start: T('#e8f7ef', '#2b9a63'),
  end: T('#e8f7ef', '#2b9a63'),
  process: T('#e8f1ff', '#2f6feb'),
  decision: T('#fff7e8', '#d68b1f'),
  io: T('#f3ecff', '#7c3aed'),
  exception: T('#fdeceb', '#dc3d43'),
  text: T('none', 'none'),
  // P1 图形库新增（配色刻意留在同一低饱和家族里，保证黑白打印仍有层次）
  subprocess: T('#e8f1ff', '#2f6feb'),
  database: T('#eef2ff', '#4c6ef5'),
  document: T('#f1f5f9', '#64748b'),
  manualInput: T('#f3ecff', '#7c3aed'),
  preparation: T('#fff7e8', '#d68b1f'),
  connector: T('#ffffff', '#475569'),
  annotation: T('none', 'none'),
  swimlane: T('#f8fafc', '#94a3b8'),
  // P2：水平/垂直泳道。内容区极浅底，标题条用 SWIMLANE_HEADER_FILL ——
  // 两者必须分得开，否则白底上白条等于没有标题区（导出与画布共用这两个值）
  swimlaneH: T('#f8fafc', '#94a3b8'),
  swimlaneV: T('#f8fafc', '#94a3b8'),
  // 数据流图（DFD）：外部实体/处理/数据存储三套语义色，
  // 与流程图区分开，避免同一张 DFD 看起来像业务流程图。
  external: T('#eef2ff', '#4c6ef5'),
  dfdProcess: T('#e8f1ff', '#2f6feb'),
  dataStore: T('#f8fafc', '#475569')
}

const FALLBACK = T('#ffffff', '#64748b')

export function nodeTheme(type: NodeType): NodeTheme {
  return NODE_THEMES[type] ?? FALLBACK
}

/** 与 erLayout.themeOf 兼容的轻量视图（历史调用点仍在用） */
export function themeOf(type: NodeType): { fill: string; stroke: string } {
  const t = nodeTheme(type)
  return { fill: t.fill, stroke: t.stroke }
}

/** 节点文字颜色 */
export const NODE_TEXT_COLOR = '#1f2937'
/** 次要文字（字段类型、备注等） */
export const MUTED_TEXT_COLOR = '#64748b'
/** 普通连线颜色 */
export const EDGE_COLOR = '#64748b'
/** 选中态颜色（画布与导出保持一致） */
export const SELECT_COLOR = '#1a73e8'
/** 画布背景 */
export const CANVAS_BG = '#fcfdff'
/** 节点投影滤镜 id（在 Canvas 的 <defs> 中定义） */
export const SHADOW_FILTER_ID = 'ds-node-shadow'
/** 箭头 marker id */
export const ARROW_ID = 'ds-arrow'
/** ERD 表格行高亮（斑马纹） */
export const TABLE_ZEBRA = '#f7f9fc'
/** PK / FK 小标签配色 */
export const PK_CHIP = { fill: '#fee2e2', text: '#b91c1c' }
export const FK_CHIP = { fill: '#dbeafe', text: '#1d4ed8' }
/** 画布与导出统一的描边宽度 */
export const STROKE_WIDTH = 1.3

/**
 * 泳道标题条底色（P2）。
 *
 * 画布、SVG 导出、drawio 导出三处共用这一个值：这三张图分别是 React 元素、
 * SVG 字符串、mxCell 样式，输出形式没法共用，但**颜色必须共用** ——
 * 否则会出现"屏幕上标题条是浅灰、导出后变成白的"这类只有底色不一样的漂移。
 */
export const SWIMLANE_HEADER_FILL = '#f1f5f9'

// 形状几何统一由 shapeRegistry 提供，这里转出去，调用点不必改
export { cornerRadius, useShadow, shapeSpec } from './shapeRegistry'
