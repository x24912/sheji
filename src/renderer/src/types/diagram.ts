/** 节点类型：覆盖 ER 图（Chen 氏）、功能结构图、用例图、业务流程图 */
export type NodeType =
  | 'entity' // 实体（矩形，E-R 总图/分图）
  | 'attribute' // 属性（椭圆）
  | 'relation' // 联系（菱形，E-R）
  | 'table' // ERD 表（表格矩形）
  | 'role' // 用例图角色（小人形）
  | 'usecase' // 用例（椭圆）
  | 'system' // 用例图系统边界（大矩形）
  | 'start' // 流程图：开始/结束（圆角矩形）
  | 'end'
  | 'process' // 处理（矩形）
  | 'decision' // 判断（菱形）
  | 'io' // 输入/输出（平行四边形）
  | 'exception' // 异常提示（五边形）
  | 'text' // 普通文本节点

export interface NodeData {
  /** 主键标记：attribute 节点为 boolean（下划线）；entity/table 节点为主键字段名列表 */
  pk?: boolean | string[]
  /** 外键标记 */
  fk?: boolean
  /** 基数标注（1:1 / 1:N / N:M），用于 ER 实体-联系-实体连线的两端 */
  cardinality?: string
  /** 判断分支文字（是/否/自定义） */
  branch?: string
  /** 用例图：include/extend 标记 */
  rel?: 'include' | 'extend'
  /** 附加样式（如边框颜色），可被 drawio 导出 */
  fillColor?: string
  strokeColor?: string
  /** 备用扩展字段 */
  [key: string]: unknown
}

export interface Node {
  id: string
  type: NodeType
  label: string
  x: number
  y: number
  w: number
  h: number
  data?: NodeData
  /** 布局锁（固定布局模式） */
  fixed?: boolean
  /**
   * 稳定业务标识（P0 地基）。
   *
   * 生成器给每个节点一个跨次生成不变的 key，例如：
   *   table:users / field:users.id / relation:users-orders / tree:模块一/1
   * "重新生成不丢手工修改"正是靠它做增量合并：按 key 认领旧节点，
   * 只更新变化的内容，位置与手工改动保留。手工新建的节点没有 key，
   * 合并时一律当作"用户自己的东西"保留下来。
   */
  sourceKey?: string
}

export type EdgeDirection = 'auto' | 'top' | 'right' | 'bottom' | 'left'

export interface Edge {
  id: string
  from: string
  to: string
  label?: string
  cardinality?: string
  direction?: { from: EdgeDirection; to: EdgeDirection }
  /**
   * 显式折点（可选）。生成器已经知道正确走线时直接给出，
   * 例如用例图里"角色沿走廊绕到目标用例"，比通用避障更准也更省算力。
   */
  points?: Array<{ x: number; y: number }>
  branch?: string
  dashed?: boolean
  /** 稳定业务标识，语义同 Node.sourceKey */
  sourceKey?: string
}

export type DiagramKind =
  | 'erTotal'
  | 'erSingle'
  | 'erd'
  | 'structure'
  | 'usecase'
  | 'flowchart'

/** 字体系列（对齐毕设云） */
export type FontFamilyKey = 'default' | 'songti' | 'heiti' | 'yahei' | 'kaiti' | 'fangsong' | 'dengxian'

export const FONT_FAMILIES: Record<FontFamilyKey, string> = {
  default: "'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif",
  songti: "'SimSun', '宋体', serif",
  heiti: "'SimHei', '黑体', sans-serif",
  yahei: "'Microsoft YaHei', '微软雅黑', sans-serif",
  kaiti: "'KaiTi', '楷体', serif",
  fangsong: "'FangSong', '仿宋', serif",
  dengxian: "'DengXian', '等线', sans-serif"
}

export type Density = 'compact' | 'standard' | 'loose'

export interface DiagramSettings {
  fontFamily: FontFamilyKey
  fontSize: number
  bold: 'normal' | 'bold' | 'bolder'
  /** E-R：实体矩形宽高 */
  entityW: number
  entityH: number
  /** E-R：属性椭圆宽高 */
  attrW: number
  attrH: number
  /** ERD：表格最小宽度 */
  tableMinW: number
  /** ERD：字段行高 */
  rowH: number
  /** 连线长度（分 ER 图属性连线） */
  edgeLen: number
  density: Density
  /** E-R 总图：主键加下划线 */
  pkUnderline: boolean
  /** E-R 总图：显示椭圆字段 */
  showAttributes: boolean
  /** E-R 总图：固定布局（禁止拖拽） */
  fixedLayout: boolean
  /** ERD：显示字段类型 */
  showFieldType: boolean
  /** ERD：显示索引标记（PK/FK 小标） */
  showIndexMark: boolean
  /** ERD：自动推断外键（user_id → users） */
  autoInferFk: boolean
  /** ERD：布局方向 */
  erdDirection: 'lr' | 'tb'
  /** ERD 列/行间距 */
  colGap: number
  rowGap: number
  /** 结构图：方向 */
  treeDirection: 'tb' | 'lr'
  /** 结构图：节点间距 / 层级间距 */
  nodeGap: number
  levelGap: number
  /** 用例图：角色宽高 / 用例宽高 */
  roleW: number
  roleH: number
  usecaseW: number
  usecaseH: number
  /** 用例图：双边模式 */
  dualSide: boolean
}

export const DEFAULT_SETTINGS: DiagramSettings = {
  fontFamily: 'default',
  fontSize: 13,
  bold: 'normal',
  entityW: 118,
  entityH: 54,
  attrW: 92,
  attrH: 42,
  tableMinW: 170,
  rowH: 22,
  edgeLen: 140,
  density: 'standard',
  pkUnderline: true,
  showAttributes: true,
  fixedLayout: false,
  showFieldType: true,
  showIndexMark: true,
  autoInferFk: true,
  erdDirection: 'lr',
  colGap: 120,
  rowGap: 110,
  treeDirection: 'tb',
  nodeGap: 30,
  levelGap: 150,
  roleW: 76,
  roleH: 84,
  usecaseW: 148,
  usecaseH: 62,
  dualSide: false
}

export interface Diagram {
  id: string
  kind: DiagramKind
  title: string
  nodes: Node[]
  edges: Edge[]
  settings: DiagramSettings
}

export function createDiagram(kind: DiagramKind, title: string): Diagram {
  return {
    id: `${kind}-${Date.now()}`,
    kind,
    title,
    nodes: [],
    edges: [],
    settings: { ...DEFAULT_SETTINGS }
  }
}
