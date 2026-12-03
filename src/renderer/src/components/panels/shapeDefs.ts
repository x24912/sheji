import type { Node, NodeType } from '../../types/diagram'

/**
 * 图形库（P1）。
 *
 * 改造前只有"双击空白新建默认节点"一条路，用户想画一个数据库圆柱、
 * 或者想让流程从"文档"开始，都只能先建一个默认矩形再想办法改 —— 改不了，
 * 因为形状由节点类型决定。图形库把这条路打开：先在库里选形状，再落到画布上。
 *
 * 这里只登记**元数据**（类型、名字、默认尺寸、分组），几何与配色仍在
 * `theme/shapeRegistry.ts` / `theme/theme.ts` —— 保持"唯一事实来源"不变，
 * 否则又会出现"库里预览是一种形状、画布上是另一种"的老问题。
 */

export interface ShapeDef {
  type: NodeType
  label: string
  /** 放进画布时的默认文案，用户可以双击改 */
  defaultText: string
  w: number
  h: number
}

export interface ShapeGroup {
  title: string
  /** 该组是否只在流程图里展示（其余图种语义对不上） */
  flowchartOnly: boolean
  /** 该组是否只在数据流图里展示 */
  dfdOnly?: boolean
  items: ShapeDef[]
}

const S = (type: NodeType, label: string, defaultText: string, w: number, h: number): ShapeDef => ({
  type,
  label,
  defaultText,
  w,
  h
})

export const SHAPE_GROUPS: ShapeGroup[] = [
  {
    title: '基本流程',
    flowchartOnly: true,
    items: [
      S('start', '开始/结束', '开始', 110, 44),
      S('process', '处理', '处理', 120, 56),
      S('decision', '判断', '条件？', 132, 74),
      S('io', '输入/输出', '输入数据', 132, 54),
      S('subprocess', '子流程', '子流程', 132, 56),
      S('preparation', '准备/循环', '准备', 124, 54)
    ]
  },
  {
    title: '数据与文档',
    flowchartOnly: true,
    items: [
      S('database', '数据库', '数据库', 104, 72),
      S('document', '文档', '报表', 120, 68),
      S('manualInput', '手动输入', '手工录入', 124, 56),
      S('annotation', '注释', '说明文字', 132, 44),
      S('connector', '连接点', 'A', 34, 34),
      S('exception', '异常', '异常', 120, 54)
    ]
  },
  {
    title: '数据流图',
    flowchartOnly: false,
    dfdOnly: true,
    items: [
      S('external', '外部实体', '外部实体', 116, 48),
      S('dfdProcess', '处理（编号框）', '处理', 132, 58),
      S('dataStore', '数据存储', '数据存储', 170, 48)
    ]
  },
  {
    title: '通用',
    flowchartOnly: false,
    items: [
      S('entity', '矩形/实体', '新节点', 130, 52),
      S('attribute', '椭圆/属性', '属性', 100, 46),
      S('relation', '菱形/联系', '联系', 116, 66),
      S('usecase', '用例', '用例', 148, 62),
      S('role', '角色', '角色', 76, 84),
      S('system', '系统边界', '系统', 300, 220),
      S('swimlane', '泳道', '泳道', 720, 180),
      S('swimlaneH', '水平泳道', '泳道', 760, 190),
      S('swimlaneV', '垂直泳道', '泳道', 240, 580),
      S('text', '纯文本', '文字', 120, 30)
    ]
  }
]

/** 展平成一个查找表，画布按 type 取默认尺寸 */
export const SHAPE_BY_TYPE: Record<string, ShapeDef> = (() => {
  const out: Record<string, ShapeDef> = {}
  for (const g of SHAPE_GROUPS) for (const it of g.items) out[it.type] = it
  return out
})()

/**
 * 按图形库的定义新建一个节点。
 *
 * `x/y` 是"落点"，这里把节点以落点为中心放置 —— 从库里拖出来时，
 * 用户是指着某个位置放的，让图形中心落在指针下比左上角落在指针下更符合直觉。
 */
export function makeNode(def: ShapeDef, x: number, y: number, id: string): Node {
  return {
    id,
    type: def.type,
    label: def.defaultText,
    x: Math.round(x - def.w / 2),
    y: Math.round(y - def.h / 2),
    w: def.w,
    h: def.h,
    // 泳道是"容器"：默认压到最底层（zIndex 缺省按 0 算），
    // 否则后放的泳道会盖住放在它里面的流程节点，看起来像节点消失了。
    ...(def.type.startsWith('swimlane') ? { zIndex: -1 } : {})
  }
}

/** 某个图种下应该展示哪些组（流程图显示全部，数据流图显示 DFD 组 + 通用组，其余只显示通用组） */
export function groupsForKind(kind: string): ShapeGroup[] {
  return SHAPE_GROUPS.filter((g) => {
    if (g.flowchartOnly) return kind === 'flowchart'
    if (g.dfdOnly) return kind === 'dfdTop' || kind === 'dfd0' || kind === 'dfd1'
    return true
  })
}
