import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import { useDiagramStore } from '../../store/useDiagramStore'
import type { DiagramKind, DiagramSettings, Edge, EdgeDirection, Node } from '../../types/diagram'
import { MAX_SCALE, MIN_SCALE, clampScale, computeFitViewport, zoomAt } from '../../utils/viewport'
import { edgeRouteFor, placeEdgeLabels, type Pt } from '../../utils/geom'
import { CANVAS_BG, EDGE_COLOR, SHADOW_FILTER_ID } from '../../theme/theme'
import { nodeHitBox } from '../../theme/shapeRegistry'
import BranchDialog from './BranchDialog'
import EdgeShape, { type LabelBox } from './EdgeShape'
import InlineEditor from './InlineEditor'
import NodeShape from './NodeShape'
import {
  IDLE,
  isGestureActive,
  reduceGesture,
  type GestureEffects,
  type GestureEvent,
  type GestureState
} from './gesture'

interface CanvasProps {
  connectDirs: { from: EdgeDirection; to: EdgeDirection }
  connecting: boolean
  onConnectingChange: (v: boolean) => void
  /** 触发自动适配视口（重新生成图后传 1） */
  fitSignal?: number
}

const GRID_SIZE = 24

/** 双击空白处新建节点的默认形状（按当前图类型给合理默认值） */
function newNodeFor(kind: DiagramKind, x: number, y: number, s: DiagramSettings): Node {
  const base = { id: nanoid(8), x: Math.round(x), y: Math.round(y), label: '新节点' }
  switch (kind) {
    case 'erd':
      return {
        ...base,
        type: 'table',
        w: s.tableMinW,
        h: 28 + s.rowH * 2 + 8,
        data: { fields: [] }
      }
    case 'usecase':
      return { ...base, type: 'usecase', w: s.usecaseW, h: s.usecaseH }
    case 'flowchart':
      return { ...base, type: 'process', w: 120, h: 60 }
    case 'structure':
      return { ...base, type: 'entity', w: 140, h: 40 }
    default:
      return { ...base, type: 'entity', w: s.entityW, h: s.entityH }
  }
}

export default function Canvas({ connectDirs, connecting, onConnectingChange, fitSignal = 0 }: CanvasProps): JSX.Element {
  const diagram = useDiagramStore((s) => s.diagrams[s.activeKind])
  const selectedIds = useDiagramStore((s) => s.selectedIds)
  const setSelected = useDiagramStore((s) => s.setSelected)
  const moveNode = useDiagramStore((s) => s.moveNode)
  const updateNode = useDiagramStore((s) => s.updateNode)
  const addNode = useDiagramStore((s) => s.addNode)
  const removeItems = useDiagramStore((s) => s.removeItems)
  const addEdge = useDiagramStore((s) => s.addEdge)
  const commit = useDiagramStore((s) => s.commit)
  const undo = useDiagramStore((s) => s.undo)
  const redo = useDiagramStore((s) => s.redo)

  const [scale, setScale] = useState(1)
  const [tx, setTx] = useState(60)
  const [ty, setTy] = useState(60)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null)
  const [branchFor, setBranchFor] = useState<string | null>(null)
  const [spaceDown, setSpaceDown] = useState(false)
  /** 手势结束后 +1，用于强制刷新连线/标签的 memo（节点引用本身没变） */
  const [gestureTick, setGestureTick] = useState(0)
  /** 右键菜单：{ 节点id, 屏幕坐标 }；右键是"编辑文字"最直观的入口 */
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)

  const svgRef = useRef<SVGSVGElement>(null)
  /** 画布容器：用于在 document 捕获阶段拦截落在画布内的原生拖拽 */
  const containerRef = useRef<HTMLDivElement>(null)
  /**
   * 手势状态机（P0 地基）。
   * 取代过去散落的 dragState / panState / panCandidate 三个 ref ——
   * 那时"当前处于什么状态"只能靠"哪个 ref 非空"推断，非法迁移无人拦截，
   * 出问题也无从排查。现在状态是显式枚举，迁移是纯函数（见 gesture.ts）。
   */
  const gestureRef = useRef<GestureState>(IDLE)
  /** 判断节点连线：记录源节点（分支弹窗确认时使用） */
  const sourceRef = useRef<string | null>(null)
  /** rAF 节流：合并同一帧内的多次 pointermove，只写一次 store */
  const pendingRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const rafRef = useRef<number | null>(null)
  const spaceRef = useRef(false)

  /** 最新视口参数（供手势回调读取，避免闭包过期） */
  const viewRef = useRef({ scale, tx, ty })
  viewRef.current = { scale, tx, ty }
  // 诊断用：把视口参数挂到 window，便于自动化脚本读取真实状态
  // （排查"图形被推到屏幕外"这类问题时，光看 DOM transform 无法区分
  //  是 state 本来就错还是渲染时被写坏）
  ;(window as unknown as Record<string, unknown>).__dsViewport = {
    scale,
    tx,
    ty,
    nodeX0: diagram.nodes[0]?.x ?? null
  }

  const kind = diagram.kind
  const settings = diagram.settings

  const nodesById = useMemo(() => {
    const m = new Map<string, Node>()
    for (const n of diagram.nodes) m.set(n.id, n)
    return m
  }, [diagram.nodes])

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])

  const renderEdges = useMemo(
    () => diagram.edges.filter((e) => nodesById.has(e.from) && nodesById.has(e.to)),
    [diagram.edges, nodesById]
  )

  /**
   * 连线路径与标签落点在这里统一算一次。
   *
   * 这两件事都是"全图相关"的（避障要看所有节点、标签要互相不重叠），
   * 放在每个 EdgeShape 里各算各的既不准确也浪费。
   *
   * 注意：E-R 总图里属性椭圆是围着实体铺开的，实体→属性这类短连线在密集时
   * 必然要"路过"同扇区的兄弟属性——那是 Chen 氏画法本身的形态，不是缺陷。
   * 所以 E-R 图的避障只看实体与联系，否则路由会为了躲属性把线绕得乱七八糟。
   *
   * 性能：`nodes` 只依赖节点数组的引用。拖拽一个节点会换掉 nodes 引用，
   * 这里就会整图重算——388 节点的 E-R 图实测要 85ms/帧（约 12fps）。
   * 因此额外维护一个"手势中"的快路径：只重算与被拖节点相连的边，
   * 其余边沿用上一帧结果（见 dragOverrides）。
   */
  const routesRef = useRef<{ key: unknown; routes: Map<string, Pt[]>; labels: Map<string, LabelBox> } | null>(null)
  const dragAnchorRef = useRef<{ id: string; nodes: Node[]; edges: Edge[] } | null>(null)

  const computeRoutes = useCallback(
    (nodes: Node[], edges: Edge[], obs: Node[]): { routes: Map<string, Pt[]>; labels: Map<string, LabelBox> } => {
      const routes = new Map<string, Pt[]>()
      const labels: Array<{ id: string; label: string; pts: Pt[]; from: Node; to: Node }> = []
      const byId = new Map(nodes.map((n) => [n.id, n]))
      for (const e of edges) {
        const from = byId.get(e.from)
        const to = byId.get(e.to)
        if (!from || !to) continue
        const pts = edgeRouteFor(e, from, to, obs)
        routes.set(e.id, pts)
        const label = e.cardinality ?? e.label ?? e.branch
        if (label) labels.push({ id: e.id, label, pts, from, to })
      }
      return { routes, labels: placeEdgeLabels(labels, nodes, settings) }
    },
    [settings]
  )

  const obstacleNodes = useMemo(
    () => (kind === 'erTotal' || kind === 'erSingle' ? diagram.nodes.filter((n) => n.type !== 'attribute') : diagram.nodes),
    [diagram.nodes, kind]
  )

  const { routeMap, labelMap } = useMemo(() => {
    // 手势进行中：只有被拖节点相关的边需要重算，且标签暂不重排（松手后再排一次）
    const drag = dragAnchorRef.current
    if (drag && routesRef.current) {
      const moved = new Set<string>()
      for (const e of drag.edges) if (e.from === drag.id || e.to === drag.id) moved.add(e.id)
      const prev = routesRef.current.routes
      const routes = new Map(prev)
      const byId = nodesById
      for (const e of drag.edges) {
        if (!moved.has(e.id)) continue
        const from = byId.get(e.from)
        const to = byId.get(e.to)
        if (!from || !to) continue
        routes.set(e.id, edgeRouteFor(e, from, to, obstacleNodes))
      }
      return { routeMap: routes, labelMap: routesRef.current.labels }
    }
    const next = computeRoutes(diagram.nodes, renderEdges, obstacleNodes)
    routesRef.current = { key: diagram.nodes, routes: next.routes, labels: next.labels }
    return { routeMap: next.routes, labelMap: next.labels }
    // gestureTick: 手势结束（引用未变）时也要重排一次
  }, [computeRoutes, diagram.nodes, renderEdges, nodesById, obstacleNodes, gestureTick])

  // ---- 视口自动适配 ----
  // 仅在图类型切换 / 显式请求适配时执行；节点增删不再触发，
  // 否则删一个节点整张图会突然缩放平移（旧行为）。
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    // 必须用 SVG 的真实像素尺寸：该 <svg> 没有 viewBox 属性，
    // svg.viewBox.baseVal 恒为 0，会把缩放钳到 15%（v0.3.0 的缺陷）。
    const rect = svg.getBoundingClientRect()
    const viewW = rect.width || svg.clientWidth
    const viewH = rect.height || svg.clientHeight
    const next = computeFitViewport(diagram.nodes, viewW, viewH)
    setScale(next.scale)
    setTx(next.tx)
    setTy(next.ty)
    // 依赖只保留 fitSignal 与图类型：nodes 数组内容变化不应重排视口
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSignal, kind])

  // ---- 滚轮缩放（原生监听以支持 preventDefault）----
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = svg.getBoundingClientRect()
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1
      // 以 ref 中的最新视口为基准，并同步回写，避免连续滚轮事件读到过期状态
      const next = zoomAt(viewRef.current, factor, e.clientX - rect.left, e.clientY - rect.top)
      viewRef.current = next
      setScale(next.scale)
      setTx(next.tx)
      setTy(next.ty)
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  // ---- 键盘：Delete 删除 / Escape 取消 / Ctrl+Z 撤销 / Ctrl+Y 重做 ----
  useEffect(() => {
    const isTyping = (t: EventTarget | null): boolean => {
      const tag = (t as HTMLElement | null)?.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && !isTyping(e.target)) {
        const key = e.key.toLowerCase()
        if (key === 'z') {
          e.preventDefault()
          if (e.shiftKey) redo()
          else undo()
          return
        }
        if (key === 'y') {
          e.preventDefault()
          redo()
          return
        }
      }
      if (isTyping(e.target)) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) {
        e.preventDefault()
        removeItems(selectedIds)
        setSelected([])
      }
      if (e.key === 'Escape') {
        setEditingId(null)
        setConnectingFrom(null)
        onConnectingChange(false)
        setBranchFor(null)
        setSelected([])
      }
      if (e.code === 'Space') {
        // 不 preventDefault：避免禁用按钮的空格激活；页面本身不滚动
        spaceRef.current = true
        setSpaceDown(true)
      }
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        spaceRef.current = false
        setSpaceDown(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [selectedIds, removeItems, setSelected, onConnectingChange, undo, redo])

  // ---- 坐标换算 ----
  /**
   * 指针屏幕坐标 → 画布世界坐标。
   *
   * 这里刻意【不】缓存 getBoundingClientRect：手势过程中画布的位置/尺寸可能变化
   * （例如就地编辑器被关掉、三栏宽度微调），用按下那一刻缓存下来的矩形换算，
   * 位移就会被放大 —— 实测"编辑器开着时拖另一个节点"会拖出 3 倍距离。
   * getBoundingClientRect 本身很便宜，且拖拽已被 rAF 节流到每帧一次。
   */
  const toWorld = useCallback((clientX: number, clientY: number): { x: number; y: number } => {
    const el = svgRef.current
    if (!el) return { x: 0, y: 0 }
    const rect = el.getBoundingClientRect()
    const v = viewRef.current
    return { x: (clientX - rect.left - v.tx) / v.scale, y: (clientY - rect.top - v.ty) / v.scale }
  }, [])

  /** 执行状态机给出的副作用（状态机本身不碰 store / DOM） */
  const applyEffects = useCallback(
    (fx: GestureEffects): void => {
      if (fx.select) setSelected(fx.select)
      if (fx.clearSelection) setSelected([])
      if (fx.commitHistory) commit()
      if (fx.moveNode) moveNode(fx.moveNode.id, fx.moveNode.x, fx.moveNode.y)
      if (fx.panTo) {
        setTx(fx.panTo.tx)
        setTy(fx.panTo.ty)
      }
    },
    [setSelected, commit, moveNode]
  )

  /** 把事件交给状态机，并把产生的一侧效果落到 store / state 上 */
  const dispatchGesture = useCallback(
    (event: GestureEvent): void => {
      const { state, effects } = reduceGesture(gestureRef.current, event)
      gestureRef.current = state
      applyEffects(effects)
    },
    [applyEffects]
  )

  // ---- 指针移动的合并刷新（同一帧只写一次 store / state）----
  const flushPointer = useCallback((): void => {
    rafRef.current = null
    const p = pendingRef.current
    if (!p) return
    pendingRef.current = null
    // 位移算法完全交给状态机：它用"按下点的世界坐标 + 增量"计算，
    // 不依赖拖动过程中可能变化的节点引用（见 gesture.ts 的说明）。
    dispatchGesture({
      type: 'pointerMove',
      pointer: { clientX: p.clientX, clientY: p.clientY, button: 0, pointerId: gestureRef.current.pointerId ?? -1 },
      scale: viewRef.current.scale
    })
  }, [dispatchGesture])

  const onPointerMove = (e: React.PointerEvent): void => {
    // 没有进行中的手势时不做任何调度（旧实现每次 hover 都会排一帧 rAF）
    if (!isGestureActive(gestureRef.current)) return
    pendingRef.current = { clientX: e.clientX, clientY: e.clientY }
    if (rafRef.current === null) rafRef.current = requestAnimationFrame(flushPointer)
  }

  const endGesture = (e?: React.PointerEvent): void => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      flushPointer()
    }
    const wasDragging = gestureRef.current.phase === 'dragging'
    dispatchGesture({
      type: 'pointerUp',
      pointer: {
        clientX: e?.clientX ?? 0,
        clientY: e?.clientY ?? 0,
        button: 0,
        pointerId: gestureRef.current.pointerId ?? -1
      }
    })
    // 手势结束：解除快路径，让连线与标签做一次完整重排
    if (wasDragging && dragAnchorRef.current) {
      dragAnchorRef.current = null
      // 触发一次重算（nodes 引用没变，用 setState 强制刷新 memo）
      setGestureTick((v) => v + 1)
    } else {
      dragAnchorRef.current = null
    }
  }

  // 窗口失焦 / 指针被系统抢走时必须回到 idle，
  // 否则会"卡在拖动中"——之后所有点击都被当成继续拖动，看起来就是再也拖不动了。
  useEffect(() => {
    const reset = (): void => {
      if (!isGestureActive(gestureRef.current)) return
      dispatchGesture({ type: 'blur' })
      dragAnchorRef.current = null
    }
    window.addEventListener('blur', reset)
    return () => window.removeEventListener('blur', reset)
  }, [dispatchGesture])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // ---- 视口缩放按钮：以画布中心为锚点 ----
  const applyViewport = (next: { scale: number; tx: number; ty: number }): void => {
    viewRef.current = next
    setScale(next.scale)
    setTx(next.tx)
    setTy(next.ty)
  }

  const zoomTo = (target: number): void => {
    const rect = svgRef.current?.getBoundingClientRect()
    const cx = (rect?.width ?? 0) / 2
    const cy = (rect?.height ?? 0) / 2
    const v = viewRef.current
    const nextScale = clampScale(target)
    const k = nextScale / v.scale
    applyViewport({
      scale: nextScale,
      tx: cx - (cx - v.tx) * k,
      ty: cy - (cy - v.ty) * k
    })
  }

  // ---- 节点 pointerdown ----
  const onNodeDown = (e: React.PointerEvent, node: Node): void => {
    e.stopPropagation()
    // 空格 / 中键：无论在节点还是空白处，都进入平移
    if (e.button === 1 || spaceRef.current) {
      dispatchGesture({
        type: 'pointerDown',
        pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
        node: null,
        scale: viewRef.current.scale,
        tx: viewRef.current.tx,
        ty: viewRef.current.ty,
        forcePan: true
      })
      return
    }
    if (e.button !== 0) return
    if (connecting) {
      if (connectingFrom === null) {
        setConnectingFrom(node.id)
      } else {
        const from = nodesById.get(connectingFrom)
        if (from && from.id !== node.id) {
          if (from.type === 'decision') {
            // 判断节点连线需选择分支
            sourceRef.current = from.id
            setBranchFor(node.id)
          } else {
            finishEdge(connectingFrom, node.id, undefined)
          }
        }
        setConnectingFrom(null)
        onConnectingChange(false)
      }
      return
    }
    // 普通选择 + 拖拽：交给状态机（pendingDrag → dragging）
    // 关掉就地编辑器时顺手让输入框失焦，避免它继续吞掉后续点击
    if (editingId !== null) {
      const active = document.activeElement
      if (active instanceof HTMLTextAreaElement) active.blur()
    }
    setEditingId(null)
    if (settings.fixedLayout) {
      // 固定布局：只选中，不进入拖拽
      setSelected([node.id])
      return
    }
    // 从 store 取节点最新位置（闭包里的 node 可能来自上一次渲染）
    const fresh = useDiagramStore.getState().diagrams[kind]?.nodes.find((n) => n.id === node.id)
    dispatchGesture({
      type: 'pointerDown',
      pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
      node: { id: node.id, x: fresh?.x ?? node.x, y: fresh?.y ?? node.y },
      scale: viewRef.current.scale,
      tx: viewRef.current.tx,
      ty: viewRef.current.ty,
      forcePan: false
    })
    // 拖拽快路径的锚点：记下当前节点/边集合，帧内只重算与它相连的边
    dragAnchorRef.current = { id: node.id, nodes: diagram.nodes, edges: diagram.edges }
  }

  const finishEdge = (fromId: string, toId: string, branch: string | undefined): void => {
    const edge: Edge = {
      id: nanoid(8),
      from: fromId,
      to: toId,
      branch,
      label: branch,
      direction: { from: connectDirs.from, to: connectDirs.to }
    }
    addEdge(edge)
  }

  // ---- 画布空白 pointerdown ----
  const onCanvasDown = (e: React.PointerEvent): void => {
    if (connecting) {
      setConnectingFrom(null)
      onConnectingChange(false)
      return
    }
    if (e.button !== 0 && e.button !== 1) return
    setEditingId(null)
    dispatchGesture({
      type: 'pointerDown',
      pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
      node: null,
      scale: viewRef.current.scale,
      tx: viewRef.current.tx,
      ty: viewRef.current.ty,
      // 空格/中键 → 直接进入平移
      forcePan: spaceRef.current || e.button === 1
    })
  }

  // ---- 双击：节点改字 / 空白处新建节点 ----
  const onNodeDoubleClick = (e: React.MouseEvent, node: Node): void => {
    e.stopPropagation()
    setEditingId(node.id)
  }

  /**
   * 按坐标找出落在某节点内的节点（从上往下取第一个命中的）。
   *
   * 为什么不能只看事件 target：Chromium 合成 dblclick 时，如果两次点击之间 DOM
   * 发生过变化（例如就地编辑器被卸载、或上一步刚新建过节点），target 可能回退成
   * <svg> 根元素甚至背景网格 rect。此时"按 target 找 data-node-id"会得到 null，
   * 于是被误判成"双击空白"，在用户明明点着某个标签时又新建了一个节点。
   *
   * 另外命中范围要用 nodeHitBox 而非节点矩形：角色名、系统标题这类文字是画在
   * 矩形之外的（角色名画在小人下方），只按矩形判定会漏掉它们 —— 用户双击角色名
   * 以为在改角色，实际点到矩形外的空白，于是又新建了一个节点。
   */
  const nodeAtPoint = useCallback(
    (clientX: number, clientY: number): Node | null => {
      const p = toWorld(clientX, clientY)
      // 与渲染顺序相反（后画的在上面），先命中上层节点
      let found: Node | null = null
      for (let i = diagram.nodes.length - 1; i >= 0; i--) {
        const n = diagram.nodes[i]
        const box = nodeHitBox(n, settings.fontSize)
        if (p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h) {
          found = n
          break
        }
      }
      return found
    },
    [diagram.nodes, toWorld, settings.fontSize]
  )

  const onCanvasDoubleClick = (e: React.MouseEvent): void => {
    // 优先按事件目标找节点（文字节点没有图形，只能靠这个路径）
    const nodeId = findAttr(e, 'data-node-id')
    if (nodeId) {
      const node = nodesById.get(nodeId)
      if (node) {
        onNodeDoubleClick(e, node)
        return
      }
    }
    // 双击连线不应新建节点（旧实现会在连线上凭空生成节点）
    if (findAttr(e, 'data-edge-id')) return
    if (connecting) return
    // 坐标兜底：落在某个节点范围内就编辑它，而不是在它身上再叠一个新节点
    const hit = nodeAtPoint(e.clientX, e.clientY)
    if (hit) {
      setSelected([hit.id])
      setEditingId(hit.id)
      return
    }
    // 确实是空白处：在双击位置新建一个节点并立即进入改字
    const w = toWorld(e.clientX, e.clientY)
    const node = newNodeFor(kind, w.x, w.y, settings)
    addNode(node)
    setSelected([node.id])
    setEditingId(node.id)
  }

  const saveEdit = (id: string, label: string): void => {
    const cur = useDiagramStore.getState().diagrams[kind]?.nodes.find((n) => n.id === id)
    if (cur && cur.label !== label) updateNode(id, { label })
    setEditingId(null)
  }

  // ---- 事件委托：通过 data-node-id / data-edge-id 定位目标 ----
  const findAttr = (e: React.SyntheticEvent, attr: string): string | null => {
    const el = (e.target as Element).closest(`[${attr}]`)
    return el?.getAttribute(attr) ?? null
  }

  /**
   * 右键菜单：把"编辑文字"做成显式入口。
   * 双击在图形上就能改字，但双击这个交互不好发现，右键菜单能让功能可见。
   */
  const onContextMenu = (e: React.MouseEvent): void => {
    const nodeId = findAttr(e, 'data-node-id')
    if (!nodeId) {
      setMenu(null)
      return
    }
    e.preventDefault()
    setMenu({ id: nodeId, x: e.clientX, y: e.clientY })
  }

  const onCanvasPointerDown = (e: React.PointerEvent): void => {
    // 阻止浏览器默认行为，否则在 SVG 上拖拽会退化成原生 HTML5 拖拽/文本选择：
    // 光标变成"禁止"、拖出半透明虚影、松手回弹，自定义拖拽完全失效。
    // （Chromium 把 SVG 文本视为可拖内容，光靠 CSS 的 user-select 挡不住。）
    e.preventDefault()
    // 指针捕获：拖拽/平移中指针移出画布也不会丢事件（旧实现会中断拖拽）
    try {
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    } catch {
      /* 某些环境不支持捕获，退化为普通事件流 */
    }
    const nodeId = findAttr(e, 'data-node-id')
    if (nodeId) {
      const node = nodesById.get(nodeId)
      if (node) {
        onNodeDown(e, node)
        return
      }
    }
    const edgeId = findAttr(e, 'data-edge-id')
    if (edgeId) {
      if (!connecting) setSelected([edgeId])
      else onCanvasDown(e)
      return
    }
    onCanvasDown(e)
  }

  /**
   * 彻底关掉画布上的原生拖拽（HTML5 Drag & Drop）。
   *
   * 只要 dragstart 没被取消，Chromium 就接管这次手势 —— 用户看到的就是
   * "禁止光标 + 半透明虚影 + 松手回弹"，节点根本拖不动。
   *
   * 这里做【五层】防护，任何单独一层在某些 Chromium 版本/元素类型上失效都不影响结果：
   *   ① document 捕获阶段拦截（下面这个 effect）—— 最硬的一层：
   *      在事件到达任何目标之前就 preventDefault，SVG 是否冒泡都不影响；
   *   ② data-draggable="false" —— 声明式标记，便于排查与测试；
   *   ③ SVG 上的 onDragStart —— React 合成事件兜底；
   *   ④ 每个图形元素渲染时带 draggable="false"；
   *   ⑤ global.css 的 -webkit-user-drag:none —— 从源头让元素不可拖。
   */
  useEffect(() => {
    const block = (e: Event): void => {
      const root = containerRef.current
      if (!root) return
      const t = e.target
      if (t instanceof Node && root.contains(t)) e.preventDefault()
    }
    const events = ['dragstart', 'drag', 'dragend', 'dragenter', 'dragover', 'drop', 'selectstart'] as const
    for (const name of events) {
      document.addEventListener(name, block, true)
    }
    return () => {
      for (const name of events) {
        document.removeEventListener(name, block, true)
      }
    }
  }, [])

  const onDragStart = (e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div
      ref={containerRef}
      data-draggable="false"
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: CANVAS_BG }}
    >
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        style={{ display: 'block', cursor: connecting ? 'crosshair' : spaceDown ? 'grab' : 'default' }}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onDoubleClick={onCanvasDoubleClick}
        onDragStart={onDragStart}
        onContextMenu={onContextMenu}
      >
        <defs>
          <marker id="arrowhead" markerWidth="7.5" markerHeight="6" refX="7.2" refY="3" orient="auto">
            <path d="M0,0.7 L7.5,3 L0,5.3 Z" fill={EDGE_COLOR} />
          </marker>
          {/* 点状/细网格用一个 pattern 填满视口，替代原先 160 个 <line> 节点 */}
            {/* 节点投影：属性节点为性能考虑不加 */}
            <filter id={SHADOW_FILTER_ID} x="-25%" y="-25%" width="150%" height="150%">
              <feDropShadow dx="0" dy="1.5" stdDeviation="2" floodColor="#0f172a" floodOpacity="0.16" />
            </filter>
          <pattern id="grid-pattern" width={GRID_SIZE} height={GRID_SIZE} patternUnits="userSpaceOnUse">
            <path
              d={`M ${GRID_SIZE} 0 L 0 0 0 ${GRID_SIZE}`}
              fill="none"
              stroke="#e6ecf4"
              strokeWidth={1}
            />
          </pattern>
        </defs>
        <rect x={0} y={0} width="100%" height="100%" fill="url(#grid-pattern)" />
        <g transform={`translate(${tx}, ${ty}) scale(${scale})`}>
          {/* 连线层 */}
          {renderEdges.map((edge) => (
            <EdgeShape
              key={edge.id}
              edge={edge}
              points={routeMap.get(edge.id) ?? []}
              label={edge.cardinality ?? edge.label ?? edge.branch}
              labelBox={labelMap.get(edge.id)}
              settings={settings}
              selected={selectedSet.has(edge.id)}
            />
          ))}
          {/* 节点层 */}
          {diagram.nodes.map((node) => (
            <NodeShape
              key={node.id}
              node={node}
              settings={settings}
              selected={selectedSet.has(node.id)}
              editing={editingId === node.id}
            />
          ))}
          {/* 连线模式起点高亮 */}
          {connectingFrom && nodesById.get(connectingFrom) && (
            <circle
              cx={nodesById.get(connectingFrom)!.x + nodesById.get(connectingFrom)!.w / 2}
              cy={nodesById.get(connectingFrom)!.y + nodesById.get(connectingFrom)!.h / 2}
              r={6}
              fill="#1a73e8"
              opacity={0.7}
            />
          )}
        </g>
      </svg>

      {/* 双击编辑浮层（DOM 层，需叠加视口变换 tx/ty） */}
      {editingId && nodesById.get(editingId) && (
        <InlineEditor
          node={nodesById.get(editingId)!}
          scale={scale}
          tx={tx}
          ty={ty}
          onSave={(label) => saveEdit(editingId, label)}
          onCancel={() => setEditingId(null)}
        />
      )}

      {/* 空画布引导：切到还没生成过的图时不至于是一片空白让人不知所措 */}
      {diagram.nodes.length === 0 && !connecting && (
        <div style={emptyStyle}>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#64748b', marginBottom: 8 }}>
            还没有内容
          </div>
          <div style={{ fontSize: 12.5, color: '#94a3b8', lineHeight: 1.9 }}>
            在左侧粘贴{kind === 'structure' || kind === 'usecase' || kind === 'flowchart' ? '文本后点击「生成」' : '建表 SQL 后点击「生成」'}
            <br />
            或直接双击画布空白处手工新建节点
          </div>
        </div>
      )}

      {/* 状态提示条 */}
      {connecting && (
        <div style={tipStyle}>
          {connectingFrom === null
            ? '请点击第一个节点（判断节点将弹出分支选择）'
            : '请点击目标节点完成连线（点空白处取消）'}
        </div>
      )}

      {/* 判断分支弹窗 */}
      {branchFor && connectingFrom === null && nodesById.get(branchFor) && (
        <BranchDialog
          nodeLabel={nodesById.get(branchFor)!.label}
          onConfirm={(branch) => {
            // branchFor 为目标节点；源节点记录在 sourceRef
            const src = sourceRef.current
            if (src) finishEdge(src, branchFor, branch)
            setBranchFor(null)
          }}
          onCancel={() => setBranchFor(null)}
        />
      )}

      {/* 右键菜单：显式的"编辑文字"入口（双击也能改，但不好发现） */}
      {menu && nodesById.get(menu.id) && (
        <>
          {/* 点击任意处关闭 */}
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 40 }}
            onPointerDown={() => setMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setMenu(null)
            }}
          />
          <div
            style={{
              position: 'fixed',
              left: Math.min(menu.x, window.innerWidth - 150),
              top: Math.min(menu.y, window.innerHeight - 90),
              zIndex: 41,
              background: '#fff',
              border: '1px solid #d5d9de',
              borderRadius: 6,
              boxShadow: '0 4px 16px rgba(15,23,42,0.14)',
              padding: 4,
              minWidth: 132
            }}
          >
            <button
              style={menuItemStyle}
              onClick={() => {
                setSelected([menu.id])
                setEditingId(menu.id)
                setMenu(null)
              }}
            >
              编辑文字
            </button>
            <button
              style={menuItemStyle}
              onClick={() => {
                removeItems([menu.id])
                setMenu(null)
              }}
            >
              删除节点
            </button>
          </div>
        </>
      )}

      {/* 缩放控制 */}
      <div style={zoomBarStyle}>
        <button
          type="button"
          onClick={() => zoomTo(scale / 1.2)}
          disabled={scale <= MIN_SCALE + 1e-6}
          style={zoomBtnStyle}
          title="缩小"
        >
          −
        </button>
        <button type="button" onClick={() => zoomTo(1)} style={{ ...zoomBtnStyle, minWidth: 52 }} title="重置为 100%">
          {Math.round(scale * 100)}%
        </button>
        <button
          type="button"
          onClick={() => zoomTo(scale * 1.2)}
          disabled={scale >= MAX_SCALE - 1e-6}
          style={zoomBtnStyle}
          title="放大"
        >
          +
        </button>
      </div>
    </div>
  )
}

const zoomBarStyle: React.CSSProperties = {
  position: 'absolute',
  right: 12,
  bottom: 12,
  display: 'flex',
  gap: 4,
  background: 'rgba(255,255,255,0.94)',
  border: '1px solid #ddd',
  borderRadius: 6,
  padding: 3
}

const zoomBtnStyle: React.CSSProperties = {
  minWidth: 26,
  height: 24,
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  fontSize: 13,
  lineHeight: '22px',
  cursor: 'pointer'
}

/** 右键菜单项 */
const menuItemStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  textAlign: 'left',
  padding: '6px 10px',
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  fontSize: 13,
  color: '#334155',
  cursor: 'pointer'
}

/** 空画布引导文案（居中，不拦截鼠标事件，方便直接双击新建节点） */
const emptyStyle: React.CSSProperties = {
  position: 'absolute',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  textAlign: 'center',
  pointerEvents: 'none',
  userSelect: 'none'
}

const tipStyle: React.CSSProperties = {
  position: 'absolute',
  top: 12,
  left: '50%',
  transform: 'translateX(-50%)',
  background: 'rgba(26,115,232,0.95)',
  color: '#fff',
  borderRadius: 20,
  padding: '6px 16px',
  fontSize: 13,
  zIndex: 20
}
