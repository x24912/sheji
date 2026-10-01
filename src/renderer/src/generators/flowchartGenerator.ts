import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node, NodeType } from '../types/diagram'
import { parseIndentText, type TreeNode } from '../parsers/indentParser'
import { densityFactor } from '../layout/erLayout'
import { layoutTree, type TreeLayoutNode } from '../layout/treeLayout'
import { estimateTextWidth } from '../utils/text'

export interface FlowchartInput {
  text: string
  settings: DiagramSettings
  title?: string
}

/** 形状推断（对齐毕设云文本生成）：开始/结束、判断（？）、输入输出、异常、处理 */
export function inferShape(label: string): NodeType {
  if (/^(开始|启动|流程开始)/.test(label)) return 'start'
  if (/[？?]|是否|对不对|成功吗|通过吗|成立/.test(label)) return 'decision'
  if (/(结束|完成|成功|失败|退出|终止|停止|流程结束)/.test(label)) return 'end'
  if (/^(输入|填写|录入|读取|输出|显示|展示|提示信息|打印)/.test(label)) return 'io'
  if (/异常|错误|报错|超时/.test(label)) return 'exception'
  return 'process'
}

function toTreeLayoutNode(tn: TreeNode, fontSize: number): TreeLayoutNode {
  const shape = inferShape(tn.label)
  const isDecision = shape === 'decision'
  return {
    id: nanoid(8),
    label: tn.label,
    branch: tn.branch,
    // 宽度按文字自适应（中文按 1em），判断节点额外加宽以容纳分支
    w: Math.min(280, Math.max(isDecision ? 150 : 124, estimateTextWidth(tn.label, fontSize) + (isDecision ? 56 : 34))),
    h: 62,
    children: tn.children.map((c) => toTreeLayoutNode(c, fontSize))
  }
}

/**
 * 业务流程图（对齐毕设云 /flowchart）：
 * 文本批量生成——判断节点子行 `是-2` / `否-5` 分支语法
 * 形状自动推断：开始/结束、判断（？/是否）、输入输出、异常、处理
 */
export function generateFlowchart(input: FlowchartInput): Diagram {
  const { text, settings, title = '业务流程图' } = input
  const { roots } = parseIndentText(text)
  const treeRoots = roots.map((r) => toTreeLayoutNode(r, settings.fontSize))

  const pos = layoutTree(treeRoots, {
    direction: 'tb',
    nodeGap: settings.nodeGap * densityFactor(settings.density),
    levelGap: settings.levelGap * densityFactor(settings.density),
    rootX: 100,
    rootY: 60
  })

  const nodes: Node[] = []
  const edges: Edge[] = []

  const place = (tn: TreeLayoutNode): void => {
    const p = pos.get(tn.id)
    if (!p) return
    const node: Node = {
      id: tn.id,
      type: inferShape(tn.label),
      label: tn.label,
      x: p.x - tn.w / 2,
      y: p.y,
      w: tn.w,
      h: tn.h,
      data: tn.branch ? { branch: tn.branch } : undefined
    }
    nodes.push(node)
    for (const child of tn.children) {
      edges.push({
        id: nanoid(8),
        from: tn.id,
        to: child.id,
        label: child.branch,
        branch: child.branch,
        /**
         * 流程图连线必须带箭头（P2 补）。
         *
         * v0.8 及以前只有虚线连线才挂 marker-end，而流程图连线都是实线 ——
         * 也就是说**生成出来的流程图一个箭头都没有**，这对手绘/生成的流程图都不成立。
         * 这里显式写 arrow，画布 / SVG / drawio 三处都会画出箭头。
         */
        arrow: 'end'
      })
      place(child)
    }
  }
  for (const root of treeRoots) place(root)

  // 平移到正坐标
  let minX = Infinity
  let minY = Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
  }
  const ox = Math.max(40 - minX, 0)
  const oy = Math.max(40 - minY, 0)
  for (const n of nodes) {
    n.x += ox
    n.y += oy
  }

  return {
    id: `flowchart-${Date.now()}`,
    kind: 'flowchart',
    title,
    nodes,
    edges,
    settings: { ...settings }
  }
}
