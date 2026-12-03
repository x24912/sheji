import { create } from 'zustand'
import type { Diagram, DiagramKind, DiagramSettings, Edge, EdgeDirection, EdgeRouting, Node, NodeStyle, StyleId } from '../types/diagram'
import { DEFAULT_SETTINGS, createDiagram } from '../types/diagram'
import { resolveStyle } from '../theme/presets'
import { AUTOSAVE_INTERVAL, writeAutoSave } from './autoSave'
import { alignNodes, distributeNodes, expandByGroup, type AlignKind, type DistributeKind } from '../utils/align'

interface Snapshot {
  diagrams: Record<string, Diagram>
  activeKind: DiagramKind
}

/** 剪贴板：复制/剪切下来的节点与连线（只带两端都在选区内的边） */
export interface Clipboard {
  nodes: Node[]
  /** from/to 用的是剪贴板内部的临时 id，粘贴时才映射成新 id */
  edges: Edge[]
}

/** 相对某个锚点的坐标补丁 */
export interface NodePatch {
  id: string
  x: number
  y: number
}

interface DiagramStore {
  diagrams: Record<string, Diagram>
  activeKind: DiagramKind
  selectedIds: string[]
  past: Snapshot[]
  future: Snapshot[]
  /** 上次自动保存的时间戳（0 表示还没保存过） */
  lastAutoSaveAt: number
  /** 剪贴板。不参与撤销：它本身不是图内容 */
  clipboard: Clipboard | null

  setActiveKind: (kind: DiagramKind) => void
  getActiveDiagram: () => Diagram
  /** 显式提交历史快照（拖拽首次移动、批量操作前调用） */
  commit: () => void
  replaceDiagram: (diagram: Diagram) => void
  /** 更新当前图参数（实时生效，不入历史） */
  updateSettings: (patch: Partial<DiagramSettings>) => void
  /**
   * 切换外观风格，并把该风格的推荐字体一并套用（论文线稿 = 宋体 12）。
   * `all=true` 时应用到全部六张图 —— 论文插图需要全篇风格统一。
   * 风格只影响渲染，不写历史（Ctrl+Z 不该撤销"换皮肤"）。
   */
  applyStyle: (style: StyleId, all?: boolean) => void
  addNode: (node: Node) => void
  /** 批量新增（粘贴/复制拖动用），只写一条历史 */
  addNodes: (nodes: Node[], edges?: Edge[], selectThem?: boolean) => void
  updateNode: (id: string, patch: Partial<Node>) => void
  moveNode: (id: string, x: number, y: number) => void
  /** 批量移动（多选/整组拖动）。不自己写历史——手势首帧会 commit */
  moveMany: (moves: NodePatch[]) => void
  removeItems: (ids: string[]) => void
  addEdge: (edge: Edge) => void
  updateEdge: (id: string, patch: Partial<Edge>) => void
  /**
   * 只改折点、**不提交历史**（P2 拖折点用）。
   *
   * 为什么不能直接用 updateEdge：它每次调用都会 commit 一次，
   * 而拖折点是逐帧下发（一帧一次），一次拖拽就能把撤销栈塞满几十条。
   * 与节点拖动同一套处理：历史由手势在"首次真正移动"时提交一次
   * （状态机给出 commitHistory 副作用）。
   */
  setEdgeWaypoints: (id: string, waypoints: Array<{ x: number; y: number }> | undefined) => void
  removeEdge: (id: string) => void
  setSelected: (ids: string[]) => void
  /** 把选区扩展到"包含同组节点"（组合后一起拖动/删除的关键） */
  expandSelection: () => void
  /** Ctrl+A：选中所有可见且未锁定的节点 */
  selectAll: () => void
  undo: () => void
  redo: () => void
  /** 重置所有图（清空画布） */
  resetAll: () => void
  /** 从项目文件恢复 */
  loadProject: (diagrams: Record<string, Diagram>, activeKind: DiagramKind) => void
  /** 崩溃恢复：从自动保存快照还原 */
  restoreAutoSave: (diagrams: Record<string, Diagram>, activeKind: DiagramKind) => void
  exportAll: () => Record<string, Diagram>

  // ---- P1 编辑能力 ----
  /** 对齐选中节点（以选区包围盒为基准） */
  align: (kind: AlignKind) => void
  /** 等距分布选中节点 */
  distribute: (kind: DistributeKind) => void
  /** 组合选中节点 */
  group: () => void
  /** 解除组合 */
  ungroup: () => void
  /** 层级：置顶 / 置底 / 上移一层 / 下移一层 */
  order: (how: 'front' | 'back' | 'forward' | 'backward') => void
  /** 设置节点的样式覆盖（属性面板 / 格式刷）；style=null 表示恢复主题 */
  setNodeStyle: (ids: string[], style: NodeStyle | null) => void
  /** 批量设置任意节点字段（锁定 / 隐藏等） */
  patchNodes: (ids: string[], patch: Partial<Node>) => void
  /** 复制选中项到剪贴板；cut=true 时为剪切 */
  copySelection: (cut?: boolean) => void
  /** 粘贴到当前图，返回新节点 id */
  paste: () => string[]
  /** 原地复制并偏移（Ctrl+D），返回新节点 id */
  duplicateSelection: (dx?: number, dy?: number) => string[]
}

/**
 * 历史快照采用「不可变引用共享」：
 * 所有更新都以展开语法生成新对象，从不就地修改旧对象，
 * 因此快照只需持有当前 diagrams 引用即可，撤销/重做不必深拷贝整份图数据
 * （旧实现 JSON.parse(JSON.stringify(...)) 在节点多时会让每次拖拽卡顿）。
 */
function snapshotOf(s: DiagramStore): Snapshot {
  return { diagrams: s.diagrams, activeKind: s.activeKind }
}

const MAX_HISTORY = 100
/** 粘贴 / 复制的默认偏移，避免副本与原件完全重叠而"看不到效果" */
export const PASTE_OFFSET = 24

const KIND_TITLES: Record<DiagramKind, string> = {
  erTotal: 'E-R 总图',
  erSingle: '分 E-R 图',
  erd: 'ERD 表关系图',
  structure: '功能结构图',
  usecase: '角色用例图',
  flowchart: '业务流程图',
  dfdTop: '顶层数据流图',
  dfd0: '0 层数据流图',
  dfd1: '1 层数据流图'
}

const ALL_KINDS = Object.keys(KIND_TITLES) as DiagramKind[]

const NODE_TYPES = new Set<string>([
  'entity',
  'attribute',
  'relation',
  'table',
  'role',
  'usecase',
  'system',
  'start',
  'end',
  'process',
  'decision',
  'io',
  'exception',
  'text',
  // P1 图形库新增的 8 种。必须登记，否则项目文件里这些类型会在载入时
  // 被打回 entity（sanitizeNodes 走白名单），表现为"存了再打开就变形"。
  'subprocess',
  'database',
  'document',
  'manualInput',
  'preparation',
  'connector',
  'annotation',
  'swimlane',
  // 数据流图专用图元（v0.9.2）。不登记的话，生成后一保存再打开，
  // 外部实体/处理/数据存储会被 sanitizeNodes 打回 entity，形状全变。
  'external',
  'dfdProcess',
  'dataStore'
])

const ROUTINGS = new Set<string>(['orthogonal', 'straight', 'curved'])

/** 只保留与默认值同类型（或可安全转成数字）的字段，防止手工改坏的项目文件带崩渲染层 */
function sanitizeSettings(raw: unknown): DiagramSettings {
  const merged = { ...DEFAULT_SETTINGS } as unknown as Record<string, unknown>
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!(key in DEFAULT_SETTINGS)) continue
      const fallback = merged[key]
      if (typeof value === typeof fallback) {
        merged[key] = value
      } else if (typeof fallback === 'number' && typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
        merged[key] = Number(value)
      }
    }
  }
  // 风格只认两个已知 id：手工改坏的项目文件回落现代风，
  // 否则设置面板会出现"两个按钮都没选中"的状态
  if (merged['style'] !== 'modern' && merged['style'] !== 'paper') merged['style'] = DEFAULT_SETTINGS.style
  return merged as unknown as DiagramSettings
}

/** 样式覆盖：只接受合法颜色/dash 串与有限数字，其余忽略（不给渲染层塞脏值） */
export function sanitizeStyle(raw: unknown): NodeStyle | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const s = raw as Record<string, unknown>
  const out: NodeStyle = {}
  for (const key of ['fill', 'stroke', 'dash'] as const) {
    const v = s[key]
    if (typeof v === 'string' && v.length > 0 && v.length <= 64) out[key] = v
  }
  if (Number.isFinite(s.strokeWidth)) out.strokeWidth = Number(s.strokeWidth)
  return Object.keys(out).length > 0 ? out : undefined
}

/** 坐标数组校验：折点被改坏会让整条 path 的 d 变成非法值、连线直接消失 */
export function finitePoints(v: unknown): Array<{ x: number; y: number }> {
  if (!Array.isArray(v)) return []
  return v.filter(
    (p): p is { x: number; y: number } =>
      !!p && typeof p === 'object' && Number.isFinite((p as { x?: unknown }).x) && Number.isFinite((p as { y?: unknown }).y)
  )
}

/** 丢弃结构损坏的节点（缺 id / 坐标非数字），避免渲染层读到 undefined 白屏 */
function sanitizeNodes(raw: unknown[]): Node[] {
  const out: Node[] = []
  const seen = new Set<string>()
  const num = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const n = item as Partial<Node>
    if (typeof n.id !== 'string' || n.id.length === 0 || seen.has(n.id)) continue
    seen.add(n.id)
    out.push({
      id: n.id,
      type: (typeof n.type === 'string' && NODE_TYPES.has(n.type) ? n.type : 'entity') as Node['type'],
      label: typeof n.label === 'string' ? n.label : '',
      x: num(n.x, 0),
      y: num(n.y, 0),
      w: Math.max(1, num(n.w, 100)),
      h: Math.max(1, num(n.h, 50)),
      data: n.data && typeof n.data === 'object' ? n.data : undefined,
      fixed: n.fixed === true,
      // sourceKey 必须原样保留：它是增量合并的"身份证"，
      // 一旦在保存/载入的途中被丢掉，重新生成就会退化成"全部覆盖"。
      sourceKey: typeof n.sourceKey === 'string' && n.sourceKey ? n.sourceKey : undefined,
      // P1 字段同理：漏掉任何一个都会表现为"存了再打开就丢了"（sourceKey 踩过这个坑）
      groupId: typeof n.groupId === 'string' && n.groupId ? n.groupId : undefined,
      zIndex: Number.isFinite(n.zIndex) ? Number(n.zIndex) : undefined,
      locked: n.locked === true ? true : undefined,
      hidden: n.hidden === true ? true : undefined,
      style: sanitizeStyle(n.style)
    })
  }
  return out
}

/** 丢弃悬挂连线（端点不存在）与重复 id */
function sanitizeEdges(raw: unknown[], nodeIds: Set<string>): Edge[] {
  const out: Edge[] = []
  const seen = new Set<string>()
  const dirs = new Set(['auto', 'top', 'right', 'bottom', 'left'])
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const e = item as Partial<Edge>
    if (typeof e.id !== 'string' || e.id.length === 0 || seen.has(e.id)) continue
    if (typeof e.from !== 'string' || typeof e.to !== 'string') continue
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) continue
    seen.add(e.id)
    // 方向字段可能被手工改坏：只接受白名单取值，其余回落 auto
    let direction: Edge['direction']
    const rawDir = e.direction as unknown
    if (rawDir && typeof rawDir === 'object') {
      const d = rawDir as { from?: unknown; to?: unknown }
      const from = (typeof d.from === 'string' && dirs.has(d.from) ? d.from : 'auto') as EdgeDirection
      const to = (typeof d.to === 'string' && dirs.has(d.to) ? d.to : 'auto') as EdgeDirection
      direction = { from, to }
    }
    // 显式折点也可能被改坏：只保留坐标有效的点，少于 2 个就当它不存在（回落到自动路由）
    const points = finitePoints(e.points)
    const waypoints = finitePoints(e.waypoints)
    const routing = typeof e.routing === 'string' && ROUTINGS.has(e.routing) ? (e.routing as EdgeRouting) : undefined
    out.push({
      ...(e as Edge),
      id: e.id,
      from: e.from,
      to: e.to,
      direction,
      points: points.length >= 2 ? points : undefined,
      // 门槛与 geom.edgeRouteFor 保持一致（1 个折点也生效）：两边不一致的话，
      // 出现"画布上看着生效了、保存再打开就没了"。
      waypoints: waypoints.length >= 1 ? waypoints : undefined,
      routing
    })
  }
  return out
}

/** 六种图的空白初始集合（初始状态与“清空”共用一份定义） */
function emptyDiagrams(): Record<string, Diagram> {
  const out: Record<string, Diagram> = {}
  for (const k of ALL_KINDS) out[k] = createDiagram(k, KIND_TITLES[k])
  return out
}

/**
 * 层级排序：有 zIndex 的按它排，没有的保持数组原顺序。
 * 关键是"整张图都没设过 zIndex 时原样返回"——旧项目文件的节点数组顺序
 * 就是它的绘制顺序，重排会让老图叠放关系发生变化。
 */
export function sortByZ(nodes: Node[]): Node[] {
  if (!nodes.some((n) => n.zIndex !== undefined)) return nodes
  return [...nodes].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
}

export const useDiagramStore = create<DiagramStore>()((set, get) => ({
  diagrams: emptyDiagrams(),
  activeKind: 'erTotal',
  selectedIds: [],
  past: [],
  future: [],
  lastAutoSaveAt: 0,
  clipboard: null,

  setActiveKind: (kind) => {
    // 切换标签只是查看视角，不进历史，避免 Ctrl+Z 出现“点了没反应”的空操作
    set({ activeKind: kind, selectedIds: [] })
  },

  getActiveDiagram: () => {
    const s = get()
    return s.diagrams[s.activeKind] ?? createDiagram(s.activeKind, s.activeKind)
  },

  commit: () => {
    const s = get()
    set({
      past: [...s.past.slice(-MAX_HISTORY), snapshotOf(s)],
      future: []
    })
  },

  replaceDiagram: (diagram) => {
    get().commit()
    set((s) => ({ diagrams: { ...s.diagrams, [diagram.kind]: diagram } }))
  },

  updateSettings: (patch) => {
    const s = get()
    const d = s.getActiveDiagram()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: { ...d, settings: { ...d.settings, ...patch } }
      }
    })
  },

  applyStyle: (style, all = false) => {
    const skin = resolveStyle(style)
    const patch: Partial<DiagramSettings> = {
      style,
      fontFamily: skin.font.family,
      fontSize: skin.font.size
    }
    const s = get()
    if (!all) {
      const d = s.getActiveDiagram()
      set({
        diagrams: {
          ...s.diagrams,
          [d.kind]: { ...d, settings: { ...d.settings, ...patch } }
        }
      })
      return
    }
    // 应用到全部图：只写 settings，不动节点坐标与内容，所以不需要重新生成
    const diagrams = { ...s.diagrams }
    for (const kind of Object.keys(diagrams) as DiagramKind[]) {
      const d = diagrams[kind]
      if (d) diagrams[kind] = { ...d, settings: { ...d.settings, ...patch } }
    }
    set({ diagrams })
  },

  addNode: (node) => {
    const s = get()
    const d = s.getActiveDiagram()
    get().commit()
    set({
      diagrams: { ...s.diagrams, [d.kind]: { ...d, nodes: [...d.nodes, node] } }
    })
  },

  addNodes: (nodes, edges, selectThem = true) => {
    if (nodes.length === 0) return
    const s = get()
    const d = s.getActiveDiagram()
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: { ...d, nodes: [...d.nodes, ...nodes], edges: [...d.edges, ...(edges ?? [])] }
      },
      selectedIds: selectThem ? nodes.map((n) => n.id) : s.selectedIds
    })
  },

  updateNode: (id, patch) => {
    const s = get()
    const d = s.getActiveDiagram()
    const target = d.nodes.find((n) => n.id === id)
    if (!target) return
    // 内容没有真正变化时不写历史（避免 Ctrl+Z“点了没反应”的空操作）
    const keys = Object.keys(patch) as Array<keyof Node>
    if (keys.every((k) => target[k] === patch[k])) return
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n))
        }
      }
    })
  },

  moveNode: (id, x, y) => {
    const s = get()
    const d = s.getActiveDiagram()
    const target = d.nodes.find((n) => n.id === id)
    if (!target) return
    if (target.x === x && target.y === y) return
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          nodes: d.nodes.map((n) => (n.id === id ? { ...n, x, y } : n))
        }
      }
    })
  },

  moveMany: (moves) => {
    if (moves.length === 0) return
    const s = get()
    const d = s.getActiveDiagram()
    const byId = new Map(moves.map((m) => [m.id, m]))
    let changed = false
    const nodes = d.nodes.map((n) => {
      const m = byId.get(n.id)
      if (!m || (n.x === m.x && n.y === m.y)) return n
      changed = true
      return { ...n, x: m.x, y: m.y }
    })
    // 一次拖动只换一次 nodes 引用：拖 20 个节点也只写一遍不可变数据
    if (!changed) return
    set({ diagrams: { ...s.diagrams, [d.kind]: { ...d, nodes } } })
  },

  removeItems: (ids) => {
    const s = get()
    const d = s.getActiveDiagram()
    // 组合整体删除：删一个成员等于删整组，否则会留下"半个组合"
    const idSet = new Set(expandByGroup(d.nodes, ids))
    const nodeIds = new Set(d.nodes.filter((n) => idSet.has(n.id)).map((n) => n.id))
    const edgeIds = new Set(d.edges.filter((e) => idSet.has(e.id)).map((e) => e.id))
    if (nodeIds.size === 0 && edgeIds.size === 0) return
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          nodes: d.nodes.filter((n) => !nodeIds.has(n.id)),
          edges: d.edges.filter(
            (e) => !edgeIds.has(e.id) && !nodeIds.has(e.from) && !nodeIds.has(e.to)
          )
        }
      },
      selectedIds: s.selectedIds.filter((id) => !idSet.has(id))
    })
  },

  addEdge: (edge) => {
    const s = get()
    const d = s.getActiveDiagram()
    // 防重复边
    if (d.edges.some((e) => e.from === edge.from && e.to === edge.to && e.branch === edge.branch)) return
    get().commit()
    set({
      diagrams: { ...s.diagrams, [d.kind]: { ...d, edges: [...d.edges, edge] } }
    })
  },

  updateEdge: (id, patch) => {
    const s = get()
    const d = s.getActiveDiagram()
    const target = d.edges.find((e) => e.id === id)
    if (!target) return
    const keys = Object.keys(patch) as Array<keyof Edge>
    if (keys.every((k) => target[k] === patch[k])) return
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          edges: d.edges.map((e) => (e.id === id ? { ...e, ...patch } : e))
        }
      }
    })
  },

  setEdgeWaypoints: (id, waypoints) => {
    const s = get()
    const d = s.getActiveDiagram()
    if (!d.edges.some((e) => e.id === id)) return
    const next = waypoints && waypoints.length > 0 ? waypoints : undefined
    // 与 updateEdge 的唯一区别：这里**不 commit**。
    // 拖折点是逐帧调用，每帧提交一次历史的话，一次拖拽就能把撤销栈塞满几十条；
    // 历史由手势在"首次真正移动"时统一提交一次（状态机的 commitHistory 副作用）。
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          edges: d.edges.map((e) => (e.id === id ? { ...e, waypoints: next } : e))
        }
      }
    })
  },

  removeEdge: (id) => {
    const s = get()
    const d = s.getActiveDiagram()
    if (!d.edges.some((e) => e.id === id)) return
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: { ...d, edges: d.edges.filter((e) => e.id !== id) }
      },
      selectedIds: s.selectedIds.filter((x) => x !== id)
    })
  },

  setSelected: (ids) => set({ selectedIds: ids }),

  expandSelection: () => {
    const s = get()
    const d = s.getActiveDiagram()
    const next = expandByGroup(d.nodes, s.selectedIds)
    if (next.length !== s.selectedIds.length) set({ selectedIds: next })
  },

  selectAll: () => {
    const d = get().getActiveDiagram()
    // 锁定节点不选：它的语义就是"别碰我"，框进来会让人以为可以一起拖
    set({ selectedIds: d.nodes.filter((n) => !n.hidden && !n.locked).map((n) => n.id) })
  },

  undo: () => {
    const s = get()
    if (s.past.length === 0) return
    const prev = s.past[s.past.length - 1]
    set({
      past: s.past.slice(0, -1),
      future: [snapshotOf(s), ...s.future].slice(0, MAX_HISTORY),
      diagrams: prev.diagrams,
      activeKind: prev.activeKind,
      selectedIds: []
    })
  },

  redo: () => {
    const s = get()
    if (s.future.length === 0) return
    const next = s.future[0]
    set({
      future: s.future.slice(1),
      past: [...s.past, snapshotOf(s)].slice(-MAX_HISTORY),
      diagrams: next.diagrams,
      activeKind: next.activeKind,
      selectedIds: []
    })
  },

  resetAll: () => {
    get().commit()
    set({ diagrams: emptyDiagrams(), selectedIds: [] })
  },

  loadProject: (diagrams, activeKind) => {
    // 容错：旧版本/手工编辑的项目文件可能缺少某些图类型或 settings 字段，
    // 缺什么补什么，损坏的节点/连线直接丢弃，否则渲染层读到 undefined 会直接白屏
    const normalized = normalizeDiagrams(diagrams)
    const kind: DiagramKind = ALL_KINDS.includes(activeKind) ? activeKind : 'erTotal'
    set({ diagrams: normalized, activeKind: kind, selectedIds: [], past: [], future: [] })
  },

  restoreAutoSave: (diagrams, activeKind) => {
    // 与打开项目同一条容错路径：快照也可能来自旧版本或写到一半
    const normalized = normalizeDiagrams(diagrams)
    const kind: DiagramKind = ALL_KINDS.includes(activeKind) ? activeKind : 'erTotal'
    set({ diagrams: normalized, activeKind: kind, selectedIds: [], past: [], future: [] })
  },

  exportAll: () => get().diagrams,

  /* ================= P1 编辑能力 ================= */

  align: (kind) => {
    const s = get()
    const d = s.getActiveDiagram()
    // 锁定 / 隐藏的节点不参与对齐：它们要么不该动，要么看不见
    const picked = d.nodes.filter((n) => s.selectedIds.includes(n.id) && !n.locked && !n.hidden)
    if (picked.length < 2) return
    const byId = new Map(picked.map((n) => [n.id, n]))
    // 只保留真的会动的节点：对齐到自身当前位置的操作不该产生空的撤销条目
    const moves = alignNodes(picked, kind).filter((p) => {
      const n = byId.get(p.id)
      return n && (n.x !== p.x || n.y !== p.y)
    })
    if (moves.length === 0) return
    // 先 commit 再批量落库：整次对齐只占一条撤销记录
    get().commit()
    get().moveMany(moves)
  },

  distribute: (kind) => {
    const s = get()
    const d = s.getActiveDiagram()
    const picked = d.nodes.filter((n) => s.selectedIds.includes(n.id) && !n.locked && !n.hidden)
    if (picked.length < 3) return
    const byId = new Map(picked.map((n) => [n.id, n]))
    const moves = distributeNodes(picked, kind).filter((p) => {
      const n = byId.get(p.id)
      return n && (n.x !== p.x || n.y !== p.y)
    })
    if (moves.length === 0) return
    get().commit()
    get().moveMany(moves)
  },

  group: () => {
    const s = get()
    const d = s.getActiveDiagram()
    const picked = d.nodes.filter((n) => s.selectedIds.includes(n.id) && !n.hidden)
    if (picked.length < 2) return
    const gid = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const pickedIds = new Set(picked.map((n) => n.id))
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          // 已有组的节点保留原组："再组合一次"不该把上一组打散
          nodes: d.nodes.map((n) => (pickedIds.has(n.id) && !n.groupId ? { ...n, groupId: gid } : n))
        }
      }
    })
  },

  ungroup: () => {
    const s = get()
    const d = s.getActiveDiagram()
    const groups = new Set(
      d.nodes.filter((n) => s.selectedIds.includes(n.id) && n.groupId).map((n) => n.groupId as string)
    )
    if (groups.size === 0) return
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          nodes: d.nodes.map((n) => (n.groupId && groups.has(n.groupId) ? { ...n, groupId: undefined } : n))
        }
      }
    })
  },

  order: (how) => {
    const s = get()
    const d = s.getActiveDiagram()
    const pickedIds = new Set(d.nodes.filter((n) => s.selectedIds.includes(n.id)).map((n) => n.id))
    if (pickedIds.size === 0) return
    // 首次改层级时把"数组顺序"固化成显式 zIndex：
    // 否则没设过 zIndex 的节点排序后都算 0，会整体跳到最底层。
    const nodes = d.nodes.map((n, i) => ({ ...n, zIndex: n.zIndex ?? i }))
    const sorted = sortByZ(nodes)
    const rest = sorted.filter((n) => !pickedIds.has(n.id))
    const moving = sorted.filter((n) => pickedIds.has(n.id))

    let next: Node[]
    if (how === 'front') {
      next = [...rest, ...moving]
    } else if (how === 'back') {
      next = [...moving, ...rest]
    } else if (how === 'forward') {
      next = [...sorted]
      // 从下往上扫，避免相邻两个都被选中时互相挤掉对方的位置
      for (let i = next.length - 2; i >= 0; i--) {
        if (pickedIds.has(next[i].id) && !pickedIds.has(next[i + 1].id)) {
          const tmp = next[i]
          next[i] = next[i + 1]
          next[i + 1] = tmp
        }
      }
    } else {
      next = [...sorted]
      for (let i = 1; i < next.length; i++) {
        if (pickedIds.has(next[i].id) && !pickedIds.has(next[i - 1].id)) {
          const tmp = next[i]
          next[i] = next[i - 1]
          next[i - 1] = tmp
        }
      }
    }
    // 压实成 0..n-1，避免反复上下移之后序号越滚越大
    const renumbered = next.map((n, i) => ({ ...n, zIndex: i }))
    get().commit()
    set({ diagrams: { ...s.diagrams, [d.kind]: { ...d, nodes: renumbered } } })
  },

  setNodeStyle: (ids, style) => {
    const s = get()
    const d = s.getActiveDiagram()
    const idSet = new Set(ids)
    if (idSet.size === 0 || !d.nodes.some((n) => idSet.has(n.id))) return
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: {
          ...d,
          nodes: d.nodes.map((n) => (idSet.has(n.id) ? { ...n, style: style === null ? undefined : { ...n.style, ...style } } : n))
        }
      }
    })
  },

  patchNodes: (ids, patch) => {
    const s = get()
    const d = s.getActiveDiagram()
    const idSet = new Set(ids)
    if (!d.nodes.some((n) => idSet.has(n.id))) return
    get().commit()
    set({
      diagrams: {
        ...s.diagrams,
        [d.kind]: { ...d, nodes: d.nodes.map((n) => (idSet.has(n.id) ? { ...n, ...patch } : n)) }
      }
    })
  },

  copySelection: (cut = false) => {
    const s = get()
    const d = s.getActiveDiagram()
    const picked = d.nodes.filter((n) => s.selectedIds.includes(n.id))
    if (picked.length === 0) return
    const idSet = new Set(picked.map((n) => n.id))
    // 只带走"两端都在选区里"的连线：连到选区外的边粘贴后端点不存在，是脏数据
    const edges = d.edges.filter((e) => idSet.has(e.from) && idSet.has(e.to))
    set({
      clipboard: {
        nodes: picked.map((n) => ({ ...n, data: n.data ? { ...n.data } : undefined })),
        edges: edges.map((e) => ({ ...e }))
      }
    })
    if (cut) get().removeItems(picked.map((n) => n.id))
  },

  paste: () => {
    const src = get().clipboard
    if (!src || src.nodes.length === 0) return []
    const stamp = Date.now().toString(36)
    // 每次粘贴另起一批新 id：连按三次 Ctrl+V 要得到三份独立副本，不能互相引用
    const idMap = new Map<string, string>()
    src.nodes.forEach((n) => idMap.set(n.id, `n-${stamp}-${idMap.size}-${Math.random().toString(36).slice(2, 6)}`))
    const nodes: Node[] = src.nodes.map((n) => ({
      ...n,
      id: idMap.get(n.id) as string,
      x: n.x + PASTE_OFFSET,
      y: n.y + PASTE_OFFSET,
      // 副本不是"生成器的节点"，也不继承原组合：
      // 否则粘贴一个成员会把副本塞进原组，拖动时莫名跟着原件一起动
      sourceKey: undefined,
      groupId: undefined
    }))
    const edges: Edge[] = src.edges.map((e) => ({
      ...e,
      id: `e-${stamp}-${Math.random().toString(36).slice(2, 6)}`,
      from: idMap.get(e.from) as string,
      to: idMap.get(e.to) as string,
      sourceKey: undefined
    }))
    get().addNodes(nodes, edges)
    // 剪贴板里的内容也一并偏移，这样再按一次 Ctrl+V 会继续往右下错开而不是叠在同一处
    set({ clipboard: { nodes: nodes.map((n) => ({ ...n, data: n.data ? { ...n.data } : undefined })), edges } })
    return nodes.map((n) => n.id)
  },

  duplicateSelection: (dx = PASTE_OFFSET, dy = PASTE_OFFSET) => {
    const s = get()
    const d = s.getActiveDiagram()
    const picked = d.nodes.filter((n) => s.selectedIds.includes(n.id))
    if (picked.length === 0) return []
    const idSet = new Set(picked.map((n) => n.id))
    const stamp = Date.now().toString(36)
    const idMap = new Map<string, string>()
    picked.forEach((n) => idMap.set(n.id, `n-${stamp}-d${idMap.size}-${Math.random().toString(36).slice(2, 6)}`))
    const nodes: Node[] = picked.map((n) => ({
      ...n,
      id: idMap.get(n.id) as string,
      x: n.x + dx,
      y: n.y + dy,
      sourceKey: undefined,
      groupId: undefined
    }))
    const edges: Edge[] = d.edges
      .filter((e) => idSet.has(e.from) && idSet.has(e.to))
      .map((e) => ({
        ...e,
        id: `e-${stamp}-d${Math.random().toString(36).slice(2, 6)}`,
        from: idMap.get(e.from) as string,
        to: idMap.get(e.to) as string,
        sourceKey: undefined
      }))
    get().addNodes(nodes, edges)
    return nodes.map((n) => n.id)
  }
}))

/* ------------------------------------------------------------------ *
 * 自动保存
 *
 * 用 store.subscribe 而不是在几十个 action 里各写一遍 schedule()：
 *  · 少侵入 —— 以后新增 action 不会漏掉自动保存；
 *  · 按内容判断 —— 只有 diagrams 真的换过引用（即发生了修改）才排期，
 *    选择集变化、切换标签等不会触发无意义的写盘。
 * ------------------------------------------------------------------ */
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let lastSavedDiagrams: unknown = null
/** 节流窗口的起点；null 表示当前没有待处理的保存 */
let autoSaveDueAt: number | null = null

/**
 * 节流调度自动保存。
 *
 * 这里刻意【不】用"每次变化都重置计时器"的防抖写法：连续编辑（拖拽、连续输入）
 * 会让计时器一直重置，等于永远不落盘，而崩溃恰恰发生在编辑过程中。
 * 改成节流后，第一次变化起最多 AUTOSAVE_INTERVAL 毫秒内必定写一次盘。
 */
function scheduleAutoSave(get: () => DiagramStore, set: (p: Partial<DiagramStore>) => void): void {
  const now = Date.now()
  if (autoSaveDueAt !== null && now < autoSaveDueAt) return // 窗口内已排期，等它触发
  autoSaveDueAt = now + AUTOSAVE_INTERVAL
  const wait = Math.max(0, autoSaveDueAt - now)
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    autoSaveDueAt = null
    const s = get()
    if (s.diagrams === lastSavedDiagrams) return
    const ok = writeAutoSave(s.diagrams, s.activeKind)
    if (ok) {
      lastSavedDiagrams = s.diagrams
      set({ lastAutoSaveAt: Date.now() })
    }
  }, wait)
}

useDiagramStore.subscribe((s, prev) => {
  if (s.diagrams === prev.diagrams) return
  scheduleAutoSave(
    () => useDiagramStore.getState(),
    (p) => useDiagramStore.setState(p)
  )
})

/** 关掉已排期的自动保存（立即落盘或标记已保存时调用，避免重复写） */
function cancelScheduled(): void {
  if (autoSaveTimer !== null) {
    clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
  autoSaveDueAt = null
}

/** 立即落盘（切换图类型、关闭窗口前调用），返回是否成功 */
export function flushAutoSave(): boolean {
  const s = useDiagramStore.getState()
  cancelScheduled()
  if (s.diagrams === lastSavedDiagrams) return true
  const ok = writeAutoSave(s.diagrams, s.activeKind)
  if (ok) {
    lastSavedDiagrams = s.diagrams
    useDiagramStore.setState({ lastAutoSaveAt: Date.now() })
  }
  return ok
}

/** 标记当前内容已保存（打开项目/恢复快照后调用，避免立刻重复写一份） */
export function markAutoSaved(): void {
  cancelScheduled()
  lastSavedDiagrams = useDiagramStore.getState().diagrams
}

function normalizeDiagrams(diagrams: Record<string, Diagram> | undefined): Record<string, Diagram> {
  const normalized: Record<string, Diagram> = {}
  for (const k of ALL_KINDS) {
    const raw = diagrams?.[k]
    if (raw && Array.isArray(raw.nodes) && Array.isArray(raw.edges)) {
      const nodes = sanitizeNodes(raw.nodes)
      const edges = sanitizeEdges(raw.edges, new Set(nodes.map((n) => n.id)))
      normalized[k] = {
        ...raw,
        id: typeof raw.id === 'string' && raw.id ? raw.id : `${k}-${Date.now()}`,
        kind: k,
        title: typeof raw.title === 'string' && raw.title ? raw.title : KIND_TITLES[k],
        nodes,
        edges,
        settings: sanitizeSettings(raw.settings)
      }
    } else {
      normalized[k] = createDiagram(k, KIND_TITLES[k])
    }
  }
  return normalized
}
