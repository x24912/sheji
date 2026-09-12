import { create } from 'zustand'
import type { Diagram, DiagramKind, DiagramSettings, Edge, EdgeDirection, Node } from '../types/diagram'
import { DEFAULT_SETTINGS, createDiagram } from '../types/diagram'
import { AUTOSAVE_INTERVAL, writeAutoSave } from './autoSave'

interface Snapshot {
  diagrams: Record<string, Diagram>
  activeKind: DiagramKind
}

interface DiagramStore {
  diagrams: Record<string, Diagram>
  activeKind: DiagramKind
  selectedIds: string[]
  past: Snapshot[]
  future: Snapshot[]
  /** 上次自动保存的时间戳（0 表示还没保存过） */
  lastAutoSaveAt: number

  setActiveKind: (kind: DiagramKind) => void
  getActiveDiagram: () => Diagram
  /** 显式提交历史快照（拖拽首次移动、批量操作前调用） */
  commit: () => void
  replaceDiagram: (diagram: Diagram) => void
  /** 更新当前图参数（实时生效，不入历史） */
  updateSettings: (patch: Partial<DiagramSettings>) => void
  addNode: (node: Node) => void
  updateNode: (id: string, patch: Partial<Node>) => void
  moveNode: (id: string, x: number, y: number) => void
  /** 删除选中项：节点（连带其连线）或连线本身 */
  removeItems: (ids: string[]) => void
  addEdge: (edge: Edge) => void
  updateEdge: (id: string, patch: Partial<Edge>) => void
  removeEdge: (id: string) => void
  setSelected: (ids: string[]) => void
  undo: () => void
  redo: () => void
  /** 重置所有图（清空画布） */
  resetAll: () => void
  /** 从项目文件恢复 */
  loadProject: (diagrams: Record<string, Diagram>, activeKind: DiagramKind) => void
  /** 崩溃恢复：从自动保存快照还原 */
  restoreAutoSave: (diagrams: Record<string, Diagram>, activeKind: DiagramKind) => void
  exportAll: () => Record<string, Diagram>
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

const KIND_TITLES: Record<DiagramKind, string> = {
  erTotal: 'E-R 总图',
  erSingle: '分 E-R 图',
  erd: 'ERD 表关系图',
  structure: '功能结构图',
  usecase: '角色用例图',
  flowchart: '业务流程图'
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
  'text'
])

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
  return merged as unknown as DiagramSettings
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
      sourceKey: typeof n.sourceKey === 'string' && n.sourceKey ? n.sourceKey : undefined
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
    let points: Edge['points']
    if (Array.isArray(e.points)) {
      const valid = e.points.filter(
        (p): p is { x: number; y: number } =>
          !!p && typeof p === 'object' &&
          Number.isFinite((p as { x?: unknown }).x) &&
          Number.isFinite((p as { y?: unknown }).y)
      )
      if (valid.length >= 2) points = valid
    }
    out.push({ ...(e as Edge), id: e.id, from: e.from, to: e.to, direction, points })
  }
  return out
}

/** 六种图的空白初始集合（初始状态与“清空”共用一份定义） */
function emptyDiagrams(): Record<string, Diagram> {
  const out: Record<string, Diagram> = {}
  for (const k of ALL_KINDS) out[k] = createDiagram(k, KIND_TITLES[k])
  return out
}

export const useDiagramStore = create<DiagramStore>()((set, get) => ({
  diagrams: emptyDiagrams(),
  activeKind: 'erTotal',
  selectedIds: [],
  past: [],
  future: [],
  lastAutoSaveAt: 0,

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

  addNode: (node) => {
    const s = get()
    const d = s.getActiveDiagram()
    get().commit()
    set({
      diagrams: { ...s.diagrams, [d.kind]: { ...d, nodes: [...d.nodes, node] } }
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

  removeItems: (ids) => {
    const s = get()
    const d = s.getActiveDiagram()
    const idSet = new Set(ids)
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

  exportAll: () => get().diagrams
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
