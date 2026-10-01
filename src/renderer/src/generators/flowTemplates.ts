/**
 * 自研流程模板（P2）：登录 / 支付 / 审批 —— 毕业设计论文里最常画的三条业务流程。
 *
 * 这个模块刻意只放"纯数据 + 纯函数"：模板是相对坐标的节点/连线描述，
 * 不持有 id、不依赖 store、画布与 DOM。这样做的原因有三：
 *  1. 单元测试可以直接跑（不需要 Electron / 渲染环境）；
 *  2. 模板面板、画布落点、批量插入等多个入口能共用同一份数据；
 *  3. 模板数据里的坐标可以被"居中放置 / 吸附网格"等版式逻辑再加工而不失真。
 *
 * 模板里的边用"节点在数组里的下标"引用两端，而不是 id：
 * id 只在 instantiateTemplate 真正落到画布时由 idFactory 生成，
 * 模板里写死 id 的话，同一张图里插入两次就会撞 id，而模板是模块级常量、无法逐一改写。
 */
import type { Edge, Node, NodeData, NodeType } from '../types/diagram'
import { estimateTextWidth } from '../utils/text'

/** 模板节点：相对坐标（左上角），导入时统一加上 origin */
export interface TemplateNode {
  type: NodeType
  label: string
  x: number
  y: number
  w: number
  h: number
  data?: NodeData
}

/**
 * 模板连线：`from`/`to` 是 `FlowTemplate.nodes` 里的下标。
 *
 * `branch` 只用于判断节点的分支（'是' / '否'）；导入时会同时写进 `branch` 与 `label`，
 * 与既有约定（flowchartGenerator 里 `label: child.branch, branch: child.branch`）保持一致。
 */
export interface TemplateEdge {
  from: number
  to: number
  label?: string
  branch?: string
}

export interface FlowTemplate {
  id: string
  name: string
  description: string
  nodes: TemplateNode[]
  edges: TemplateEdge[]
}

/** 模板列表类型别名：面板组件、store 的动作参数可以直接复用同一个签名 */
export type FlowTemplates = FlowTemplate[]

/* ------------------------------------------------------------------ *
 * 尺寸与版式约定（三个模板共用）
 *
 *  · 主干节点竖直排成一列，分支（"否"）节点放右侧另一列、与主干同一行 ——
 *    这样"否"分支是一条很短的横向线，不会横穿主干节点。
 *  · 两列之间留出 COL_GAP 宽的空白竖带：需要回到上游节点的回环线（重试登录、重新支付）
 *    正好走这条带子，既不用压过任何节点，也不必绕到整张图外面去。
 *  · 行距取"上一行底边 + 60"，满足版式要求的层间距，同时给竖直连线留出够长的箭头。
 * ------------------------------------------------------------------ */

/** 两列之间的空白竖带宽度（版式要求列间距 ≥ 40，这里留充裕些给回环线走） */
const COL_GAP = 60

/** 模板字号：与 DEFAULT_SETTINGS.fontSize 一致，宽度估算才能对上实际渲染 */
const TPL_FONT_SIZE = 13

/** 主干列列心：三个模板主干里最宽的都是判断菱形（w=170），列心取 85 时它的左边界正好在 x=0 */
const MAIN_X = 170 / 2

/** 向上取到偶数 */
function even(n: number): number {
  return Math.ceil(n / 2) * 2
}

/**
 * 图元尺寸：宽度按标签文字估算，再向上取到偶数。
 *
 * 用 estimateTextWidth 而不是拍固定宽度：中文标签长短差得很远
 * （"归档"两个字 vs "驳回并通知申请人"八个字），固定宽度要么把长标签挤出框外，
 * 要么让短标签的节点白占一大块，列心也就没法算准。
 * 取偶数是为了让 `列心 - w/2` 一定是整数，模板刚落地时不会出现半像素坐标。
 */
function shapeBox(type: NodeType, label: string): { w: number; h: number } {
  const text = estimateTextWidth(label, TPL_FONT_SIZE)
  if (type === 'decision') return { w: even(Math.max(170, text + 56)), h: 76 }
  if (type === 'io') return { w: even(Math.max(150, text + 44)), h: 54 }
  if (type === 'start' || type === 'end') return { w: even(Math.max(120, text + 40)), h: 48 }
  return { w: even(Math.max(140, text + 36)), h: 56 }
}

/**
 * 按"列心 + 顶边"声明一个节点。
 *
 * 模板里写列心而不是左边界：同一列的节点宽度并不相同，
 * 写左边界就得为每个节点手算一次 `列心 - w/2`，改一处标签宽度整列都要重算；
 * 写列心则天生居中，列与列的间距也一眼看得出来。
 */
function at(type: NodeType, label: string, cx: number, y: number, data?: NodeData): TemplateNode {
  const { w, h } = shapeBox(type, label)
  const node: TemplateNode = { type, label, x: cx - w / 2, y, w, h }
  if (data) node.data = data
  return node
}

/* -------------------------------- 登录流程 -------------------------------- */

/**
 * 右侧分支列的列心：主干最宽节点（菱形 w=170）的右边界 170 + COL_GAP，
 * 再加上本列最宽节点"是否超过重试次数？"（w=174）的一半 87。
 */
const LOGIN_AUX_X = 170 + COL_GAP + 87

const login: FlowTemplate = {
  id: 'login',
  name: '登录流程',
  description: '账号密码登录：校验失败先提示错误，超过重试次数则锁定账号，否则回到输入页重试',
  nodes: [
    at('start', '开始', MAIN_X, 0),
    at('io', '输入账号密码', MAIN_X, 108),
    at('process', '校验账号密码', MAIN_X, 222),
    at('decision', '账号密码正确？', MAIN_X, 338),
    at('process', '生成登录凭证', MAIN_X, 474),
    at('end', '进入首页', MAIN_X, 590),
    // 错误/重试分支与"账号密码正确？"同一行：这条"否"线只是一段横向短路
    at('process', '提示错误', LOGIN_AUX_X, 338),
    at('decision', '是否超过重试次数？', LOGIN_AUX_X, 454),
    at('end', '锁定账号', LOGIN_AUX_X, 590)
  ],
  edges: [
    { from: 0, to: 1 },
    { from: 1, to: 2 },
    { from: 2, to: 3 },
    { from: 3, to: 4, branch: '是' },
    { from: 3, to: 6, branch: '否' },
    { from: 4, to: 5 },
    { from: 6, to: 7 },
    { from: 7, to: 8, branch: '是' },
    /*
     * 重试回环：从右下角的"是否超过重试次数？"回到"输入账号密码"。
     * 目标在上方同侧，所以这条线必然是往上的回边；把它交给正交路由后，
     * 竖段会落在两列之间那条 COL_GAP 空白带里（x 在主干右边界 170 与分支左边界 230 之间），
     * 既不会压住"提示错误"，也不用横穿整张图 —— 这也是把分支列放在右侧、
     * 而把回环目标放在主干顶部的原因。
     */
    { from: 7, to: 1, branch: '否' }
  ]
}

/* -------------------------------- 支付流程 -------------------------------- */

/** 右侧分支列的列心：170 + COL_GAP，再加上本列最宽节点"支付失败提示"（w=140）的一半 70 */
const PAYMENT_AUX_X = 170 + COL_GAP + 70

const payment: FlowTemplate = {
  id: 'payment',
  name: '支付流程',
  description: '提交订单→校验库存→发起支付→支付成功判定；支付失败可重新支付，库存不足直接终止',
  nodes: [
    at('start', '开始', MAIN_X, 0),
    at('process', '提交订单', MAIN_X, 108),
    at('process', '校验库存', MAIN_X, 224),
    at('decision', '库存充足？', MAIN_X, 340),
    at('process', '发起支付', MAIN_X, 476),
    at('decision', '支付成功？', MAIN_X, 592),
    at('process', '更新订单状态', MAIN_X, 728),
    at('end', '结束', MAIN_X, 844),
    at('process', '支付失败提示', PAYMENT_AUX_X, 592),
    // 缺货是终止分支，"缺货提示"直接与"库存充足？"同一行，横线过去即到
    at('end', '缺货提示', PAYMENT_AUX_X, 340)
  ],
  edges: [
    { from: 0, to: 1 },
    { from: 1, to: 2 },
    { from: 2, to: 3 },
    { from: 3, to: 4, branch: '是' },
    { from: 3, to: 9, branch: '否' },
    { from: 4, to: 5 },
    { from: 5, to: 6, branch: '是' },
    { from: 5, to: 8, branch: '否' },
    { from: 6, to: 7 },
    /*
     * 重新支付回环：从"支付失败提示"回到"发起支付"。
     * 两端只隔一行（N8 在第 5 行、N4 在第 4 行），直接连线只擦过两列之间的空白带，
     * 连主干节点都不碰，因此这里不额外做绕行，交给自动路由即可。
     */
    { from: 8, to: 4, branch: '否' }
  ]
}

/* -------------------------------- 审批流程 -------------------------------- */

/** 右侧分支列的列心：170 + COL_GAP，再加上本列最宽节点"驳回并通知申请人"（w=144）的一半 72 */
const APPROVAL_AUX_X = 170 + COL_GAP + 72

const approval: FlowTemplate = {
  id: 'approval',
  name: '审批流程',
  description: '提交申请→主管审批→金额阈值判断→财务复核→归档，任一环节驳回都通知申请人',
  nodes: [
    at('start', '开始', MAIN_X, 0),
    at('process', '提交申请', MAIN_X, 108),
    at('process', '直属主管审批', MAIN_X, 224),
    at('decision', '主管通过？', MAIN_X, 340),
    // 驳回是终态，与"主管通过？"同一行，横向短线即到，不再往下续
    at('end', '驳回并通知申请人', APPROVAL_AUX_X, 340),
    at('decision', '金额是否超过阈值', MAIN_X, 476),
    at('end', '归档', APPROVAL_AUX_X, 476),
    at('process', '财务复核', MAIN_X, 612),
    at('decision', '复核通过？', MAIN_X, 728),
    at('end', '驳回并通知申请人', APPROVAL_AUX_X, 728),
    at('end', '归档', MAIN_X, 864)
  ],
  edges: [
    { from: 0, to: 1 },
    { from: 1, to: 2 },
    { from: 2, to: 3 },
    { from: 3, to: 5, branch: '是' },
    { from: 3, to: 4, branch: '否' },
    { from: 5, to: 7, branch: '是' },
    { from: 5, to: 6, branch: '否' },
    { from: 7, to: 8 },
    { from: 8, to: 10, branch: '是' },
    { from: 8, to: 9, branch: '否' }
  ]
}

/** 三个自研模板（顺序即面板里的展示顺序） */
export const FLOW_TEMPLATES: FlowTemplates = [login, payment, approval]

/**
 * 把模板"落地"成真正的节点与边。
 *
 * @param origin    模板 (0,0) 在画布上的落点（即包围盒左上角对齐到这里）
 * @param idFactory id 生成器由调用方注入：测试里传自增计数器就能得到确定结果，
 *                  正式使用传 nanoid —— 模板本身因此不必依赖任何 id 库。
 */
export function instantiateTemplate(
  tpl: FlowTemplate,
  origin: { x: number; y: number },
  idFactory: () => string
): { nodes: Node[]; edges: Edge[] } {
  // 先建节点再建边：边要用节点 id，顺序反过来拿不到
  const nodes: Node[] = tpl.nodes.map((t) => {
    const node: Node = {
      id: idFactory(),
      type: t.type,
      label: t.label,
      // 取整：半像素坐标会让 SVG 描边发虚，导出到 drawio 也会留下 .5
      x: Math.round(t.x + origin.x),
      y: Math.round(t.y + origin.y),
      w: t.w,
      h: t.h
    }
    // data 浅拷贝：模板是模块级常量，多次实例化时不能共享同一个对象引用
    if (t.data) node.data = { ...t.data }
    return node
  })

  const edges: Edge[] = tpl.edges.map((t) => {
    const edge: Edge = {
      id: idFactory(),
      from: nodes[t.from].id,
      to: nodes[t.to].id,
      // 流程图连线不带走箭头（只有箭头没有方向）就不成立，所以模板边一律带上
      arrow: 'end'
    }
    // 分支文字同时写进 branch 与 label：branch 供分支判定/标注排版用，label 直接渲染，
    // 既有约定（见 flowchartGenerator）就是两者都写，少写一个就会让某条渲染路径丢字。
    const text = t.branch ?? t.label
    if (text) {
      edge.label = text
      if (t.branch) edge.branch = t.branch
    }
    return edge
  })

  return { nodes, edges }
}

/**
 * 模板在相对坐标下的包围盒尺寸，供调用方居中放置（如 origin = 画布中心 - size/2）。
 *
 * 按实际节点算而不是按"列心 × 行数"估：节点宽度是随标签估算出来的，
 * 只有逐个取 min/max 才能保证"居中放置"真的居中。
 */
export function templateSize(tpl: FlowTemplate): { w: number; h: number } {
  if (tpl.nodes.length === 0) return { w: 0, h: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of tpl.nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + n.w)
    maxY = Math.max(maxY, n.y + n.h)
  }
  return { w: maxX - minX, h: maxY - minY }
}
