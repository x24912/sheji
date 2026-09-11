/** 树形布局：Reingold–Tilford 简化版（子树宽度累计 + 居中） */

export interface TreeLayoutNode {
  id: string
  label: string
  branch?: string
  children: TreeLayoutNode[]
  w: number
  h: number
}

export interface TreeLayoutOptions {
  /** tb=根在上垂直展开；lr=根在左水平展开 */
  direction: 'tb' | 'lr'
  /** 同层节点间距 */
  nodeGap: number
  /** 父子层级间距 */
  levelGap: number
  /** 根节点坐标 */
  rootX: number
  rootY: number
}

function subtreeExtent(node: TreeLayoutNode, opts: TreeLayoutOptions): { main: number; sub: number } {
  // main=沿展开方向的尺寸（宽 for tb，高 for lr）；sub=垂直方向的尺寸
  const main = opts.direction === 'tb' ? node.w : node.h
  if (node.children.length === 0) return { main, sub: opts.direction === 'tb' ? node.h : node.w }
  let subSum = 0
  let maxSub = 0
  for (const c of node.children) {
    const e = subtreeExtent(c, opts)
    subSum += e.main + opts.nodeGap
    maxSub = Math.max(maxSub, e.sub)
  }
  subSum -= opts.nodeGap
  return { main: Math.max(main, subSum), sub: (opts.direction === 'tb' ? node.h : node.w) + opts.levelGap + maxSub }
}

export function layoutTree(
  roots: TreeLayoutNode[],
  opts: TreeLayoutOptions
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>()

  // 递归布局：返回该子树占用的总宽度（tb）或总高度（lr）
  const place = (node: TreeLayoutNode, x: number, y: number): number => {
    result.set(node.id, { x, y })
    if (node.children.length === 0) {
      return opts.direction === 'tb' ? node.w : node.h
    }
    const childGap = opts.nodeGap
    const childExtents = node.children.map((c) => subtreeExtent(c, opts))
    const totalMain = childExtents.reduce((s, e) => s + e.main, 0) + childGap * (node.children.length - 1)
    let cursor = -totalMain / 2
    let maxSub = 0
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i]
      const ext = childExtents[i]
      const childMain = ext.main
      let childPos: { x: number; y: number }
      if (opts.direction === 'tb') {
        childPos = { x: x + cursor + childMain / 2, y: y + node.h + opts.levelGap }
      } else {
        childPos = { x: x + node.w + opts.levelGap, y: y + cursor + childMain / 2 }
      }
      const sub = place(child, childPos.x, childPos.y)
      maxSub = Math.max(maxSub, sub)
      cursor += childMain + childGap
    }
    return opts.direction === 'tb' ? totalMain : maxSub
  }

  // 多根：水平排列
  let cursor = 0
  for (const root of roots) {
    const ext = subtreeExtent(root, opts)
    let pos: { x: number; y: number }
    if (opts.direction === 'tb') {
      pos = { x: opts.rootX + cursor + ext.main / 2, y: opts.rootY }
    } else {
      pos = { x: opts.rootX, y: opts.rootY + cursor + ext.main / 2 }
    }
    place(root, pos.x, pos.y)
    cursor += ext.main + opts.nodeGap * 2
  }

  return result
}
