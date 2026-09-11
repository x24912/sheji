import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import { parseIndentText, type TreeNode } from '../parsers/indentParser'
import { densityFactor } from '../layout/erLayout'
import { layoutTree, type TreeLayoutNode } from '../layout/treeLayout'
import { estimateTextWidth } from '../utils/text'

export interface StructureInput {
  text: string
  settings: DiagramSettings
  title?: string
}

function toTreeLayoutNode(tn: TreeNode, idMap: Map<string, string>, fontSize: number): TreeLayoutNode {
  const id = nanoid(8)
  idMap.set(id, tn.label)
  // 节点宽度按文本自适应（中文 1 字 ≈ fontSize 宽），并限制在合理范围
  const textW = estimateTextWidth(tn.label, fontSize) + 30
  const w = Math.max(96, Math.min(textW, 260))
  const h = 42
  return {
    id,
    label: tn.label,
    branch: tn.branch,
    w,
    h,
    children: tn.children.map((c) => toTreeLayoutNode(c, idMap, fontSize))
  }
}

/**
 * 功能结构图：缩进文本 → 树形图（横/竖向可切换）
 * 对齐毕设云 /structure：节点 80×40（横向）/ 60×130（竖向）
 */
export function generateStructure(input: StructureInput): Diagram {
  const { text, settings, title = '功能结构图' } = input
  const { roots } = parseIndentText(text)
  const idMap = new Map<string, string>()
  const treeRoots = roots.map((r) => toTreeLayoutNode(r, idMap, settings.fontSize))

  const lr = settings.treeDirection === 'lr'
  const df = densityFactor(settings.density)
  const pos = layoutTree(treeRoots, {
    direction: settings.treeDirection,
    nodeGap: settings.nodeGap * df,
    levelGap: settings.levelGap * df,
    rootX: 100,
    rootY: 80
  })

  const nodes: Node[] = []
  const edges: Edge[] = []

  const place = (tn: TreeLayoutNode): void => {
    const p = pos.get(tn.id)
    if (!p) return
    const node: Node = {
      id: tn.id,
      type: 'entity',
      label: tn.label,
      x: lr ? p.x : p.x - tn.w / 2,
      y: lr ? p.y - tn.h / 2 : p.y,
      w: tn.w,
      h: tn.h
    }
    nodes.push(node)
    for (const child of tn.children) {
      edges.push({ id: nanoid(8), from: tn.id, to: child.id })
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
    id: `structure-${Date.now()}`,
    kind: 'structure',
    title,
    nodes,
    edges,
    settings: { ...settings }
  }
}
