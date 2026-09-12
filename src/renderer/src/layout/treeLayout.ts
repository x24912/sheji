/**
 * 树形布局：Reingold–Tilford 简化版。
 *
 * 关键点：以「子树实际宽度」为单位做相邻紧凑排布，父节点居中于自己的子节点。
 *
 * 旧实现用"给父节点预留自身宽度的槽位"来排兄弟，于是当父节点是个很长的
 * 判断节点（如"支付是否成功？"约 200px）时，它的孩子会被推得很远，
 * 同一层的兄弟间距从 30px 到 248px 不等 —— 这也是"看着不整齐"的主因之一。
 * 现在改为：先量出每棵子树的宽度，紧凑地挨着放（间距 = nodeGap），
 * 父节点只在自己比子树更宽时才占用额外空间，父节点居中于子树块。
 */

export interface TreeLayoutNode {
  id: string
  label: string
  branch?: string
  /** 稳定业务标识，透传给 Node.sourceKey */
  sourceKey?: string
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

/** 沿展开方向的自身尺寸 */
function mainOf(n: TreeLayoutNode, dir: 'tb' | 'lr'): number {
  return dir === 'tb' ? n.w : n.h
}

/** 垂直方向的自身尺寸 */
function subOf(n: TreeLayoutNode, dir: 'tb' | 'lr'): number {
  return dir === 'tb' ? n.h : n.w
}

/** 子树在展开方向上占用的宽度 */
function subtreeMain(n: TreeLayoutNode, opts: TreeLayoutOptions): number {
  if (n.children.length === 0) return mainOf(n, opts.direction)
  let sum = 0
  for (const c of n.children) sum += subtreeMain(c, opts) + opts.nodeGap
  sum -= opts.nodeGap
  // 父节点比子树还宽时（长文本），子树块至少要能容下父节点
  return Math.max(mainOf(n, opts.direction), sum)
}

/**
 * 递归排布：`start` 是分配给这棵子树在展开方向上区间的左（上）边界，
 * 返回该子树实际占用的长度。父节点居中于自己的子节点块。
 */
function placeSubtree(
  node: TreeLayoutNode,
  start: number,
  crossStart: number,
  opts: TreeLayoutOptions,
  out: Map<string, { x: number; y: number }>
): void {
  const dir = opts.direction
  const mySelfMain = mainOf(node, dir)
  const mySelfSub = subOf(node, dir)

  if (node.children.length === 0) {
    const mainPos = start + mySelfMain / 2
    if (dir === 'tb') out.set(node.id, { x: mainPos, y: crossStart + mySelfSub / 2 })
    else out.set(node.id, { x: crossStart + mySelfSub / 2, y: mainPos })
    return
  }

  // 子节点块的总宽（紧凑相邻）
  let childrenMain = 0
  for (const c of node.children) childrenMain += subtreeMain(c, opts) + opts.nodeGap
  childrenMain -= opts.nodeGap

  // 父节点居中于子节点块；若父节点更宽，则子块整体居中于父节点
  const ownMain = Math.max(mySelfMain, childrenMain)
  const ownStart = start + (ownMain - mySelfMain) / 2
  const childStart = start + (ownMain - childrenMain) / 2

  const parentMainPos = ownStart + mySelfMain / 2
  if (dir === 'tb') out.set(node.id, { x: parentMainPos, y: crossStart + mySelfSub / 2 })
  else out.set(node.id, { x: crossStart + mySelfSub / 2, y: parentMainPos })

  const childCrossStart = crossStart + mySelfSub + opts.levelGap
  let cursor = childStart
  for (const c of node.children) {
    const w = subtreeMain(c, opts)
    placeSubtree(c, cursor, childCrossStart, opts, out)
    cursor += w + opts.nodeGap
  }
}

export function layoutTree(
  roots: TreeLayoutNode[],
  opts: TreeLayoutOptions
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>()
  if (roots.length === 0) return result

  // 多根：沿展开方向依次排开
  let cursor = 0
  for (const root of roots) {
    const w = subtreeMain(root, opts)
    placeSubtree(root, cursor, 0, opts, result)
    cursor += w + opts.nodeGap * 2
  }

  // 平移到 rootX / rootY 为左上角
  let minMain = Infinity
  let minSub = Infinity
  for (const p of result.values()) {
    if (opts.direction === 'tb') {
      minMain = Math.min(minMain, p.x)
      minSub = Math.min(minSub, p.y)
    } else {
      minMain = Math.min(minMain, p.y)
      minSub = Math.min(minSub, p.x)
    }
  }
  if (!Number.isFinite(minMain)) return result
  const shiftMain = opts.direction === 'tb' ? opts.rootX - minMain : opts.rootY - minMain
  const shiftSub = opts.direction === 'tb' ? opts.rootY - minSub : opts.rootX - minSub
  const shifted = new Map<string, { x: number; y: number }>()
  for (const [id, p] of result) {
    shifted.set(
      id,
      opts.direction === 'tb' ? { x: p.x + shiftMain, y: p.y + shiftSub } : { x: p.x + shiftSub, y: p.y + shiftMain }
    )
  }
  return shifted
}
