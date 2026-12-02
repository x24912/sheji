import type { FontFamilyKey, NodeType, StyleId } from '../types/diagram'
import {
  CANVAS_BG,
  EDGE_COLOR,
  FK_CHIP,
  MUTED_TEXT_COLOR,
  NODE_TEXT_COLOR,
  PK_CHIP,
  SELECT_COLOR,
  STROKE_WIDTH,
  SWIMLANE_HEADER_FILL,
  TABLE_ZEBRA,
  nodeTheme as modernNodeTheme,
  type NodeTheme
} from './theme'
import { shapeSpec } from './shapeRegistry'

/**
 * 外观风格（皮肤）注册表。
 *
 * 为什么单独开一个文件，而不是继续往 theme.ts 里塞常量：
 * theme.ts 是"现代彩色风"的唯一事实来源，数值已经被画布 / SVG / PNG / drawio
 * 四个渲染器共享；皮肤化要做的是把这些数值变成**可切换的一组**，
 * 而不是再造第二套散落的常量。
 *
 * 约定：
 * - `modern` 里的每个值都必须与 theme.ts 现有常量**逐项相等**，这样旧项目、
 *   旧导出、旧测试的渲染结果一个像素都不变（tests/style.test.ts 有断言守着）；
 * - `paper` 只覆盖观感参数（颜色 / 描边 / 圆角 / 投影 / 标签底衬 / 字体），
 *   不碰几何与布局 —— 所以切换风格不需要重新生成，也不会改动节点坐标；
 * - 皮肤只影响渲染，不进入撤销历史。
 */

/** ERD 表格的皮肤参数（表头 / 斑马纹 / 字段分隔线 / PK·FK 标记） */
export interface TableSkin {
  /** 表头填充；null 表示用 accent→accentTo 渐变（现代风） */
  headerFill: string | null
  /** 表头标题文字色 */
  headerText: string
  /** 表头下边线；null = 不额外画（现代风靠字段分隔线收边） */
  headerLine: string | null
  /** 斑马纹颜色；null = 不画 */
  zebra: string | null
  /** 字段行分隔线 */
  divider: string
  /** PK/FK 标记画法：彩色胶囊 / 纯文字 / 不画 */
  mark: 'chip' | 'text' | 'none'
  pk: { fill: string; text: string }
  fk: { fill: string; text: string }
}

/** 连线标签底衬的皮肤参数 */
export interface LabelSkin {
  bg: string
  /** 描边色；null = 不描边（论文风：白底方块，不再画胶囊边） */
  border: string | null
  text: string
  /** 'half' = 胶囊圆角；数字 = 固定圆角 */
  radius: number | 'half'
}

export interface StyleSkin {
  id: StyleId
  name: string
  /** 是否单色（论文线稿）：导出白底、审计"无彩色"等规则都看它 */
  monochrome: boolean
  /** 推荐排版：切换风格时一并套用（之后用户手动改字体仍以用户为准） */
  font: { family: FontFamilyKey; size: number }
  text: string
  muted: string
  edge: string
  edgeWidth: number
  strokeWidth: number
  /** 圆角：null = 跟随 shapeRegistry 里每种形状自己的圆角 */
  radius: number | null
  /** 投影：null = 跟随 shapeRegistry；false = 一律不画 */
  shadow: boolean | null
  label: LabelSkin
  /** 系统边界（use case 大框）的填充 */
  boundaryFill: string
  /** 泳道标题条底色（画布 / SVG / drawio 三处共用） */
  swimlaneHeader: string
  canvasBg: string
  /** 画布网格线颜色（只影响屏幕，不进导出） */
  grid: string
  /** 选中态颜色（只影响屏幕，不进导出） */
  selection: string
  table: TableSkin
  /** 节点配色（text / annotation 返回 none） */
  nodeTheme: (type: NodeType) => NodeTheme
  /** 实际圆角（已合并皮肤覆盖） */
  radiusOf: (type: NodeType) => number
  /** 实际是否投影（已合并皮肤覆盖） */
  shadowOf: (type: NodeType) => boolean
}

// ---------------------------------------------------------------------------
// modern：与 v0.9 完全一致（数值直接引用 theme.ts，不做任何二次定义）
// ---------------------------------------------------------------------------
const MODERN: StyleSkin = {
  id: 'modern',
  name: '现代彩色',
  monochrome: false,
  font: { family: 'default', size: 13 },
  text: NODE_TEXT_COLOR,
  muted: MUTED_TEXT_COLOR,
  edge: EDGE_COLOR,
  edgeWidth: 1.4,
  strokeWidth: STROKE_WIDTH,
  radius: null,
  shadow: null,
  label: { bg: '#ffffff', border: '#e2e8f0', text: '#475569', radius: 'half' },
  boundaryFill: 'rgba(248,250,252,0.65)',
  swimlaneHeader: SWIMLANE_HEADER_FILL,
  canvasBg: CANVAS_BG,
  grid: '#e6ecf4',
  selection: SELECT_COLOR,
  table: {
    headerFill: null,
    headerText: '#ffffff',
    headerLine: null,
    zebra: TABLE_ZEBRA,
    divider: '#eef1f6',
    mark: 'chip',
    pk: { ...PK_CHIP },
    fk: { ...FK_CHIP }
  },
  nodeTheme: (type) => modernNodeTheme(type),
  radiusOf: (type) => shapeSpec(type).radius,
  shadowOf: (type) => shapeSpec(type).shadow
}

// ---------------------------------------------------------------------------
// paper：论文线稿（纯黑 1px、白底、无投影、直角、PK/FK 纯文字）
// ---------------------------------------------------------------------------
const INK = '#000000'
/** 线稿节点：白底黑线。白色填充在纸面上等于"无填充"，但能让连线被节点挡住（与彩色风一致） */
const PAPER_NODE: NodeTheme = { fill: '#ffffff', stroke: INK, accent: '#ffffff', accentTo: '#ffffff' }
/** 纯文字节点（text / annotation）不画底 */
const PAPER_TEXT: NodeTheme = { fill: 'none', stroke: 'none', accent: 'none', accentTo: 'none' }

const PAPER: StyleSkin = {
  id: 'paper',
  name: '论文线稿',
  monochrome: true,
  font: { family: 'songti', size: 12 },
  text: INK,
  muted: '#333333',
  edge: INK,
  edgeWidth: 1,
  strokeWidth: 1,
  radius: 0,
  shadow: false,
  label: { bg: '#ffffff', border: null, text: INK, radius: 0 },
  boundaryFill: 'none',
  swimlaneHeader: '#f2f2f2',
  canvasBg: '#ffffff',
  grid: '#f0f0f0',
  selection: SELECT_COLOR,
  table: {
    headerFill: '#ffffff',
    headerText: INK,
    headerLine: INK,
    zebra: null,
    divider: '#d9d9d9',
    mark: 'text',
    pk: { fill: 'none', text: INK },
    fk: { fill: 'none', text: INK }
  },
  nodeTheme: (type) => (type === 'text' || type === 'annotation' ? PAPER_TEXT : PAPER_NODE),
  radiusOf: () => 0,
  shadowOf: () => false
}

const SKINS: Record<StyleId, StyleSkin> = { modern: MODERN, paper: PAPER }

/** 可选风格（设置面板按这个顺序展示） */
export const STYLE_IDS: StyleId[] = ['modern', 'paper']

/**
 * 取风格。未知/缺省值一律回落 modern —— 旧项目文件与手工改坏的文件
 * 都按"原来的样子"渲染，不会因为皮肤功能上线而变样。
 */
export function resolveStyle(id: StyleId | undefined): StyleSkin {
  return (id && SKINS[id]) || MODERN
}
