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
  // P1 图形库新增：论文流程图/结构图里的常见标准图元。
  // 只加"类型 + 几何 + 配色"，不新建图种、不影响任何生成器，
  // 因此旧项目文件打开后与以前完全一致。
  | 'subprocess' // 子流程（矩形 + 左右竖线）
  | 'database' // 数据库（圆柱）
  | 'document' // 文档（底部波浪边矩形）
  | 'manualInput' // 手动输入（顶边右倾）
  | 'preparation' // 准备/循环（六边形）
  | 'connector' // 连接点（小圆，跨页接续）
  | 'annotation' // 注释（无填充文本框）
  | 'swimlane' // 泳道（虚线分区容器）
  // P2：水平/垂直泳道。差别只在标题条的位置 ——
  // 水平泳道流程往右走，标题竖排在左侧；垂直泳道流程往下走，标题横排在上方。
  | 'swimlaneH'
  | 'swimlaneV'
  // 数据流图（DFD）专用图元。与流程图共用"矩形/菱形"会画不出标准画法：
  // 处理要带编号表头、数据存储要带 D1 编号格、外部实体在教材里是独立颜色。
  | 'external' // 外部实体（矩形）
  | 'dfdProcess' // 处理（顶部编号表头 + 处理名）
  | 'dataStore' // 数据存储（左侧编号格的开口矩形）

/** 连线走线方式；缺省按 orthogonal（旧行为，旧项目文件没有这个字段） */
export type EdgeRouting = 'orthogonal' | 'straight' | 'curved'

/**
 * 单个节点的可选样式覆盖（P1 属性面板 / 格式刷）。
 * 字段缺省即"跟随主题配色"，所以旧项目文件不需要任何迁移。
 */
export interface NodeStyle {
  fill?: string
  stroke?: string
  /** 描边宽度；缺省跟随主题的 STROKE_WIDTH */
  strokeWidth?: number
  /** 虚线的 dash 串，如 "6 4" */
  dash?: string
}

export interface NodeData {
  /** 主键标记：attribute 节点为 boolean（下划线）；entity/table 节点为主键字段名列表 */
  pk?: boolean | string[]
  /** 外键标记 */
  fk?: boolean
  /** 基数标注（1:1 / 1:N / N:M），用于 ER 实体-联系-实体连线的两端 */
  cardinality?: string
  /** 判断分支文字（是/否/自定义） */
  branch?: string
  /** DFD 编号：处理用 "1" / "2"，数据存储用 "D1" / "D2"（画在表头或左侧编号格里） */
  code?: string
  /** 用例图：include/extend 标记 */
  rel?: 'include' | 'extend'
  /** 附加样式（如边框颜色），可被 drawio 导出 */
  fillColor?: string
  strokeColor?: string
  /**
   * 增量合并的基准标签：生成器每次把"当时生成出来的写法"记在这里。
   * 有了它才能区分「用户手工改过标签」（保留用户写法）与「数据源里的注释变了」
   * （图应当跟随新数据），否则改了 SQL 注释图就再也跟不上。
   */
  sourceLabel?: string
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
  /**
   * 所属组合 id（P1 组合）。同组节点一起选中、一起拖动。
   * 用"扁平标记"而不是嵌套树：论文图里组合基本只有一层，
   * 扁平结构让命中、撤销、导出、旧文件容错都不用递归。
   */
  groupId?: string
  /** 层级：数值大的画在上面。缺省按数组顺序（与旧行为一致） */
  zIndex?: number
  /** 锁定：不可拖动、不可删除，避免误碰画好的部分 */
  locked?: boolean
  /** 隐藏：不参与渲染与命中，但保留在数据里（可随时显示回来） */
  hidden?: boolean
  /** 样式覆盖（缺省跟随主题） */
  style?: NodeStyle
}

export type EdgeDirection = 'auto' | 'top' | 'right' | 'bottom' | 'left'

/**
 * 连线端点锚位（P2 拖拽连线 / 端点重连）。
 * `auto` 表示"朝对面节点求形状边界交点"（v0.8 及以前的唯一做法，旧项目文件缺字段时也走它）。
 */
export type PortId = 'auto' | 'top' | 'right' | 'bottom' | 'left'

export interface EdgePorts {
  from: PortId
  to: PortId
}

/**
 * 箭头方向（P2）。
 *
 * 之所以要单开一个字段：v0.8 之前只有虚线连线才挂 `marker-end`，
 * 实线（也就是流程图的默认连线）**根本没有箭头** —— 手绘流程图缺了它就不成立。
 * 缺省值仍是 `'end'`，但旧项目文件里没有这个字段，渲染时按"没有箭头"兼容，
 * 只有新画的连线才带箭头，避免打开旧图时观感突变。
 */
export type EdgeArrow = 'none' | 'end' | 'both' | 'start'

/** 线型（P2）：缺省 solid */
export type EdgeLineStyle = 'solid' | 'dashed'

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
  /**
   * 显式折点。优先于自动路由：用户明确摆好的走线不该被避障逻辑改写。
   * 生成器已经知道正确走线时也会直接给出（如用例图的"走廊"绕行）。
   */
  waypoints?: Array<{ x: number; y: number }>
  /** 走线方式；缺省 orthogonal（旧行为） */
  routing?: EdgeRouting
  /**
   * 两端锚位（P2）。缺省（不写）等价于两端都是 auto：
   * 端点落在两个节点的连心线与边界的交点上，与 v0.8 完全一致。
   * 拖拽连线或拖动端点重连时才会写入具体锚位（top/right/bottom/left）。
   */
  ports?: EdgePorts
  /** 箭头方向（P2）；缺省见 EdgeArrow 注释 */
  arrow?: EdgeArrow
  /** 线型（P2）；缺省 solid。旧字段 dashed 仍然生效 */
  lineStyle?: EdgeLineStyle
}

export type DiagramKind =
  | 'erTotal'
  | 'erSingle'
  | 'erd'
  | 'structure'
  | 'usecase'
  | 'flowchart'
  // 标准数据流图：顶层图（一个系统加工 + 外部实体）、0 层图（编号加工 + 数据存储）、
  // 1 层图（把 0 层里的某一个加工展开成 1.1 / 1.2 …）
  | 'dfdTop'
  | 'dfd0'
  | 'dfd1'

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

/**
 * 外观风格（皮肤）。
 *
 * - `modern`：v0.9 及以前的彩色现代风（低饱和填充 + 同色描边 + 柔和投影），默认值；
 * - `paper`：论文线稿风（纯黑 1px 线、白底、无投影、直角、宋体、PK/FK 纯文字）。
 *
 * 风格只影响渲染（颜色/描边/圆角/投影/字体/标签底衬），
 * 不改节点坐标、尺寸与生成结果 —— 所以切换风格不需要重新生成。
 * 旧项目文件没有这个字段时由 sanitizeSettings 自动回落 `modern`。
 */
export type StyleId = 'modern' | 'paper'

export interface DiagramSettings {
  /** 外观风格 */
  style: StyleId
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
  // ---- P1 画布交互（全部有默认值，旧项目文件缺这些字段时自动回落） ----
  /** 网格吸附：拖动时把位置吸附到 GRID 的整数倍 */
  snapToGrid: boolean
  /** 参考线吸附：拖动时与其他节点的边/中线对齐并显示参考线 */
  smartGuides: boolean
  /**
   * 空白左键拖动 = 平移（兼容旧版）。
   * 缺省 false：空白拖动是框选（P1 的新默认），按住空格/中键仍然是平移。
   * 老用户习惯改不掉时可以打开这个开关，行为与 v0.7 完全一致。
   */
  blankDragPan: boolean
  /** 显示画布标尺 */
  showRuler: boolean
  /** 显示右下角小地图 */
  showMinimap: boolean
  /** 网格吸附步长（世界坐标像素） */
  gridSize: number
}

export const DEFAULT_SETTINGS: DiagramSettings = {
  style: 'modern',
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
  dualSide: false,
  snapToGrid: false,
  smartGuides: true,
  blankDragPan: false,
  showRuler: false,
  showMinimap: false,
  gridSize: 24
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
