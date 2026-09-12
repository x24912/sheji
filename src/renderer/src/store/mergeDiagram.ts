import type { Diagram, Edge, Node } from '../types/diagram'

/**
 * 增量合并（"重新生成不丢手工修改"）。
 *
 * 生成器每次都从 SQL / 缩进文本重新构造整张图。直接整体替换的话，
 * 用户双击改过的标签、拖过位置的节点、手工新建的节点全都会被打回原样
 * —— 实测：把实体标签 "order_items / 订单明细表" 改成 "订单明细表" 后，
 * 再点一次「生成」就又变回去了（用户反馈的正是这个）。
 *
 * 这里按 `sourceKey`（生成器给的稳定业务标识，如 table:order_items、
 * field:users.id、tree:模块A/1-子项）认领旧节点：
 *   · 标签：用户在图上改过就保留用户的写法；
 *   · 位置/尺寸：保留用户摆好的，不再每次重排；
 *   · 手工新建的节点与连线（没有 sourceKey）：整条保留，绝不删除；
 *   · 结构真变了（SQL 里删了表、大纲改了层级）：该消失的照常消失。
 */

export interface MergeStats {
  /** 新生成的节点里认领到旧节点的数量 */
  matched: number
  /** 用户改过标签、被保留下来的数量 */
  keptLabels: number
  /** 手工新建、被完整保留的节点数量 */
  manualKept: number
  /** 新出现的节点数量 */
  added: number
  /** 旧图里有、新图里没有（被删掉）的生成节点数量 */
  removed: number
}

export interface MergeResult {
  diagram: Diagram
  stats: MergeStats
}

const EMPTY_STATS = (added = 0): MergeStats => ({
  matched: 0,
  keptLabels: 0,
  manualKept: 0,
  added,
  removed: 0
})

/**
 * 给生成器产出的每个节点记下"生成器当时给的标签"。
 *
 * 这是判断"用户是否手工改过标签"的唯一依据：不能简单地比较
 * old.label !== fresh.label —— 那样"SQL 注释改了"也会被当成用户改名，
 * 于是图再也跟不上 SQL 的变化。
 *
 * 必须在【首次生成】时就写上，否则第一张图永远学不到基准值
 * （之前只在合并时写，导致基准值一直是 undefined，判断退化成
 *  "一律当作改过"，SQL 注释变化也就永远不生效）。
 */
export function stampSourceLabels(diagram: Diagram): Diagram {
  return {
    ...diagram,
    nodes: diagram.nodes.map((n) =>
      n.data?.sourceLabel === n.label ? n : { ...n, data: { ...n.data, sourceLabel: n.label } }
    )
  }
}

/** 把新生成的结果合并到 prev 之上。
 * prev 为空或还没有内容时原样返回 newly —— 首次生成的行为与旧版完全一致。
 */
export function mergeDiagram(prev: Diagram | undefined, newly: Diagram): MergeResult {
  const stamped = stampSourceLabels(newly)
  if (!prev || prev.nodes.length === 0) {
    return { diagram: stamped, stats: EMPTY_STATS(stamped.nodes.length) }
  }

  const oldByKey = new Map<string, Node>()
  for (const n of prev.nodes) {
    if (n.sourceKey) oldByKey.set(n.sourceKey, n)
  }

  const stats = EMPTY_STATS()
  /** 新图的节点 id → 合并后实际使用的 id */
  const finalIdOf = new Map<string, string>()
  const nodes: Node[] = []

  for (const fresh of stamped.nodes) {
    const old = fresh.sourceKey ? oldByKey.get(fresh.sourceKey) : undefined
    if (!old) {
      nodes.push(fresh)
      finalIdOf.set(fresh.id, fresh.id)
      stats.added++
      continue
    }
    stats.matched++
    // 沿用旧 id：连线、选中态、撤销历史里的引用都还指向它
    finalIdOf.set(fresh.id, old.id)

    /**
     * 判断"用户是否手工改过这个标签"。
     *
     * 不能简单地比较 old.label !== fresh.label —— 那样"SQL 注释改了"也会被当成
     * 用户改名，于是图再也跟不上 SQL 的变化。
     * 所以每次生成都在 data.sourceLabel 里记下"生成器当时给的值"：
     *   · old.label === old.data.sourceLabel  → 用户没动过 → 采用新的生成值；
     *   · old.label !== old.data.sourceLabel  → 用户改过   → 保留用户的写法；
     *   · 没有 sourceLabel（旧项目文件）      → 无法判断，保守地保留用户手上的值。
     */
    const prevSource = typeof old.data?.sourceLabel === 'string' ? old.data.sourceLabel : undefined
    const labelEdited = prevSource === undefined ? true : old.label !== prevSource
    if (labelEdited) stats.keptLabels++

    const label = labelEdited ? old.label : fresh.label
    nodes.push({
      ...fresh,
      id: old.id,
      label,
      // fresh 已被 stampSourceLabels 打过基准值，这里直接沿用
      // 保留用户摆好的位置与尺寸
      x: old.x,
      y: old.y,
      w: old.w,
      h: old.h,
      fixed: old.fixed
    })
  }

  // 手工新建的节点（无 sourceKey）整条保留
  for (const m of prev.nodes) {
    if (m.sourceKey) continue
    if (finalIdOf.has(m.id)) continue
    nodes.push(m)
    finalIdOf.set(m.id, m.id)
    stats.manualKept++
  }

  const finalIds = new Set(finalIdOf.values())
  const edges: Edge[] = []
  const seenEdge = new Set<string>()
  const pushEdge = (e: Edge, from: string, to: string): void => {
    const key = `${from}->${to}#${e.branch ?? ''}`
    if (seenEdge.has(key)) return
    seenEdge.add(key)
    edges.push({ ...e, from, to })
  }

  // 生成器管理的连线：以新图为准，端点 id 换成合并后的
  for (const e of newly.edges) {
    const from = finalIdOf.get(e.from)
    const to = finalIdOf.get(e.to)
    if (!from || !to) continue
    if (!finalIds.has(from) || !finalIds.has(to)) continue
    pushEdge(e, from, to)
  }
  // 手工连线：旧图里没有 sourceKey 的边，两端还在就保留
  const freshEdgeKeys = new Set(newly.edges.map((e) => e.sourceKey).filter(Boolean) as string[])
  for (const pe of prev.edges) {
    if (pe.sourceKey) {
      // 生成器管理的边：如果新图里还有就已被上面处理，没有则丢弃
      if (freshEdgeKeys.has(pe.sourceKey)) continue
      continue
    }
    if (!finalIds.has(pe.from) || !finalIds.has(pe.to)) continue
    pushEdge(pe, pe.from, pe.to)
  }

  // 被删掉的生成节点：旧图里有 key、新图里没有
  const freshKeys = new Set(newly.nodes.map((n) => n.sourceKey).filter(Boolean) as string[])
  stats.removed = prev.nodes.filter((n) => n.sourceKey && !freshKeys.has(n.sourceKey)).length

  return { diagram: { ...newly, nodes, edges }, stats }
}

export type MergeMode = 'merge' | 'overwrite'

export interface GenerateOutcome {
  diagram: Diagram
  stats: MergeStats
  /** 一句话总结，用于状态栏提示 */
  summary: string
}

function summarize(stats: MergeStats, mode: MergeMode): string {
  if (mode === 'overwrite') return '已重新生成（覆盖了手工修改）'
  const parts: string[] = []
  if (stats.keptLabels > 0) parts.push(`保留 ${stats.keptLabels} 处手工文字`)
  if (stats.manualKept > 0) parts.push(`保留 ${stats.manualKept} 个手工节点`)
  if (stats.matched > 0) parts.push(`沿用 ${stats.matched} 个节点的位置`)
  if (stats.added > 0) parts.push(`新增 ${stats.added} 个`)
  if (stats.removed > 0) parts.push(`移除 ${stats.removed} 个`)
  return parts.length ? `已生成（${parts.join('，')}）` : '已生成 ✓'
}

/** 按模式产出最终图，调用点不必各写一份逻辑 */
export function applyGenerateMode(prev: Diagram | undefined, newly: Diagram, mode: MergeMode): GenerateOutcome {
  if (mode === 'overwrite') {
    return { diagram: newly, stats: EMPTY_STATS(newly.nodes.length), summary: summarize(EMPTY_STATS(), 'overwrite') }
  }
  const { diagram, stats } = mergeDiagram(prev, newly)
  return { diagram, stats, summary: summarize(stats, 'merge') }
}
