import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import { useDiagramStore, sortByZ } from '../../store/useDiagramStore'
import type { DiagramKind, DiagramSettings, Edge, EdgeDirection, Node, NodeStyle, PortId } from '../../types/diagram'
import { FONT_FAMILIES } from '../../types/diagram'
import { MAX_SCALE, MIN_SCALE, clampScale, computeFitViewport, zoomAt } from '../../utils/viewport'
import { edgeRouteFor, placeEdgeLabels, portAnchor, type Pt } from '../../utils/geom'
import { nodesInMarquee, type Box, type Guide as GuideLine } from '../../utils/align'
import { PORTS, insertWaypointOnRoute, nearestPort, removeWaypoint, resolveDropTarget } from '../../utils/edgeEdit'

/**
 * P2：连接点的命中半径（屏幕像素）。
 * 按当前缩放换算成世界半径再用 —— 放大画布之后小圆点仍然是"好点中"的固定手感，
 * 与吸附阈值（SNAP_SCREEN_PX）是同一套考虑。
 */
const PORT_HIT_SCREEN_PX = 11
import { SHADOW_FILTER_ID } from '../../theme/theme'
import { resolveStyle } from '../../theme/presets'
import { nodeHitBox } from '../../theme/shapeRegistry'
import { makeNode, type ShapeDef } from '../panels/shapeDefs'
import AlignToolbar from './AlignToolbar'
import BranchDialog from './BranchDialog'
import ContextMenu, { type MenuAction } from './ContextMenu'
import EdgeShape, { type LabelBox } from './EdgeShape'
import InlineEditor from './InlineEditor'
import Minimap from './Minimap'
import NodeShape from './NodeShape'
import Ruler from './Ruler'
import {
  IDLE,
  isGestureActive,
  marqueeBoxOf,
  reduceGesture,
  type DragMember,
  type GestureEffects,
  type GestureEvent,
  type GestureState,
  type SnapCandidate
} from './gesture'

interface CanvasProps {
  connectDirs: { from: EdgeDirection; to: EdgeDirection }
  connecting: boolean
  onConnectingChange: (v: boolean) => void
  /** 触发自动适配视口（重新生成图后传 1） */
  fitSignal?: number
  /** 图形库"待放置"的形状（点选后到画布上点一下即落位） */
  pendingShape?: ShapeDef | null
  /** 放置完成后清掉待放置状态 */
  onShapePlaced?: () => void
}

const GRID_SIZE = 24
/** 方向键微移步长；按住 Shift 时走大步 */
const NUDGE_SMALL = 1
const NUDGE_BIG = 10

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
    case 'dfdTop':
      return { ...base, type: 'external', w: 116, h: 48 }
    case 'dfd0':
      return { ...base, type: 'dfdProcess', w: 132, h: 58, data: { code: '' } }
    case 'dfd1':
      return { ...base, type: 'dfdProcess', w: 132, h: 58, data: { code: '' } }
    default:
      return { ...base, type: 'entity', w: s.entityW, h: s.entityH }
  }
}

export default function Canvas({
  connectDirs,
  connecting,
  onConnectingChange,
  fitSignal = 0,
  pendingShape = null,
  onShapePlaced
}: CanvasProps): JSX.Element {
  const diagram = useDiagramStore((s) => s.diagrams[s.activeKind])
  const selectedIds = useDiagramStore((s) => s.selectedIds)
  const setSelected = useDiagramStore((s) => s.setSelected)
  const moveMany = useDiagramStore((s) => s.moveMany)
  const updateNode = useDiagramStore((s) => s.updateNode)
  const addNode = useDiagramStore((s) => s.addNode)
  const addNodes = useDiagramStore((s) => s.addNodes)
  const removeItems = useDiagramStore((s) => s.removeItems)
  const addEdge = useDiagramStore((s) => s.addEdge)
  const commit = useDiagramStore((s) => s.commit)
  const undo = useDiagramStore((s) => s.undo)
  const redo = useDiagramStore((s) => s.redo)
  const align = useDiagramStore((s) => s.align)
  const distribute = useDiagramStore((s) => s.distribute)
  const groupNodes = useDiagramStore((s) => s.group)
  const ungroup = useDiagramStore((s) => s.ungroup)
  const order = useDiagramStore((s) => s.order)
  const patchNodes = useDiagramStore((s) => s.patchNodes)
  const setNodeStyle = useDiagramStore((s) => s.setNodeStyle)
  const copySelection = useDiagramStore((s) => s.copySelection)
  const paste = useDiagramStore((s) => s.paste)
  const duplicateSelection = useDiagramStore((s) => s.duplicateSelection)
  const selectAll = useDiagramStore((s) => s.selectAll)
  const expandSelection = useDiagramStore((s) => s.expandSelection)

  const [scale, setScale] = useState(1)
  const [tx, setTx] = useState(60)
  const [ty, setTy] = useState(60)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null)
  const [branchFor, setBranchFor] = useState<string | null>(null)
  const [spaceDown, setSpaceDown] = useState(false)
  /** 手势结束后 +1，用于强制刷新连线/标签的 memo（节点引用本身没变） */
  const [gestureTick, setGestureTick] = useState(0)
  /** 右键菜单：屏幕坐标 + 它当时指向的对象 */
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId: string | null; edgeId: string | null } | null>(null)
  /** 框选矩形（世界坐标），仅在拖动中出现 */
  const [marquee, setMarquee] = useState<Box | null>(null)
  /** 吸附参考线 */
  const [guides, setGuides] = useState<GuideLine[]>([])
  /** 状态栏提示（双击空白/放置形状等轻量反馈） */
  const [hint, setHint] = useState<string | null>(null)
  /** 当前指针（屏幕坐标，供标尺指示线与状态栏坐标显示） */
  const [cursor, setCursor] = useState<{ x: number; y: number; world: Pt } | null>(null)
  /** 格式刷：已经"刷"下来的样式；null 表示未激活 */
  const [brush, setBrush] = useState<NodeStyle | null>(null)
  /**
   * P2：从连接点拖拽连线时的预览线（世界坐标）。
   * `target` 是当前落点，用来高亮目标连接点 —— 有了它才知道"松手会连到哪"。
   */
  const [connectPreview, setConnectPreview] = useState<{
    from: Pt
    to: Pt
    target: { nodeId: string; port: PortId } | null
  } | null>(null)
  /** P2：拖动端点重连时的预览线（另一端锚点 → 当前指针） */
  const [endpointPreview, setEndpointPreview] = useState<{ edgeId: string; end: 'from' | 'to'; to: Pt } | null>(null)
  /**
   * P2：当前悬停的节点 id —— 决定要不要把它的 4 个连接点画出来。
   * 悬停即显示（而不是只在连线模式下显示）：连接点本来就是"能不能从这里拉线"的提示，
   * 平时藏起来用户就不知道有这个能力。
   */
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null)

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
  /**
   * P2：判断节点分支弹窗的"落点"信息。
   * 拖拽连线落到判断节点上时，弹窗确认后不仅要知道连到谁，还要知道落在哪个连接点，
   * 否则从某个端口拉出来的线在确认分支后会跳回"自动求交点"。
   */
  const pendingDropRef = useRef<{ toId: string; toPort: PortId; fromPort: PortId } | null>(null)
  /** rAF 节流：合并同一帧内的多次 pointermove，只写一次 store */
  const pendingRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const rafRef = useRef<number | null>(null)
  const spaceRef = useRef(false)
  /** 框选矩形的最新值（松手时要用它算命中，state 会过期一帧） */
  const marqueeRef = useRef<Box | null>(null)
  /** 形状放置模式下，pointerup 的落点 */
  const dropRef = useRef<{ x: number; y: number; pointerId: number } | null>(null)
  /** 形状库拖拽：已经越过阈值、真正在拖 */
  const libDragRef = useRef<{ def: ShapeDef; moved: boolean } | null>(null)
  /**
   * 最新一版的 endGesture。
   * 放在 ref 里是为了让"window 上的兜底收尾"只注册一次监听，
   * 却能调到每一帧最新的实现（endGesture 依赖 store 的一堆 action）。
   */
  const endGestureRef = useRef<() => void>(() => {})
  /**
   * 最新一版的 finishEdge。
   * applyEffects 是 useCallback，直接引用 finishEdge 会永远拿到首次渲染那一版，
   * 而 finishEdge 依赖 connectDirs（用户可以改连线方向）—— 那样改完方向后
   * 新画的线仍然用旧方向。走 ref 保证每次调用都是最新实现。
   */
  const finishEdgeRef = useRef<
    (fromId: string, toId: string, branch: string | undefined, drop?: { fromPort: PortId; toPort: PortId }) => void
  >(() => {})

  /** 最新视口参数（供手势回调读取，避免闭包过期） */
  const viewRef = useRef({ scale, tx, ty })
  viewRef.current = { scale, tx, ty }

  /** 画布可视区尺寸（标尺与小地图都需要） */
  const canvasSize = useCanvasSize(containerRef)

  const kind = diagram.kind
  const settings = diagram.settings
  /** 当前外观风格：画布底色 / 网格 / 箭头颜色都跟着它走（与导出一致） */
  const skin = resolveStyle(settings.style)

  /** 隐藏节点不参与渲染、命中与吸附；层级按 zIndex 排（没设过则保持原顺序） */
  const visibleNodes = useMemo(() => sortByZ(diagram.nodes.filter((n) => !n.hidden)), [diagram.nodes])

  const nodesById = useMemo(() => {
    const m = new Map<string, Node>()
    for (const n of diagram.nodes) m.set(n.id, n)
    return m
  }, [diagram.nodes])

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])

  // 诊断用：把视口参数挂到 window，便于自动化脚本读取真实状态
  // （排查"图形被推到屏幕外"这类问题时，光看 DOM transform 无法区分
  //  是 state 本来就错还是渲染时被写坏）
  ;(window as unknown as Record<string, unknown>).__dsViewport = {
    scale,
    tx,
    ty,
    nodeX0: diagram.nodes[0]?.x ?? null
  }
  /**
   * 当前手势状态（诊断用）。
   * 排查"点不动/拖不动"这类问题时，只看 DOM 无法区分"状态机卡住了"
   * 还是"事件没派发"，必须有办法从外部读到真实状态。
   */
  ;(window as unknown as Record<string, unknown>).__dsPhase = gestureRef.current.phase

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
  /** 多选拖动时"被移动的全部 id"，快路径要按整组重算相关边 */
  const dragIdsRef = useRef<Set<string>>(new Set())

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
    () =>
      kind === 'erTotal' || kind === 'erSingle'
        ? visibleNodes.filter((n) => n.type !== 'attribute')
        : visibleNodes,
    [visibleNodes, kind]
  )

  const { routeMap, labelMap } = useMemo(() => {
    // 手势进行中：只有与被拖节点相关的边需要重算，且标签暂不重排（松手后再排一次）
    const drag = dragAnchorRef.current
    if (drag && routesRef.current) {
      const moved = new Set<string>()
      for (const e of drag.edges) {
        if (dragIdsRef.current.has(e.from) || dragIdsRef.current.has(e.to)) moved.add(e.id)
      }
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
    const next = computeRoutes(visibleNodes, renderEdges, obstacleNodes)
    routesRef.current = { key: diagram.nodes, routes: next.routes, labels: next.labels }
    return { routeMap: next.routes, labelMap: next.labels }
    // gestureTick: 手势结束（引用未变）时也要重排一次
  }, [computeRoutes, diagram.nodes, visibleNodes, renderEdges, nodesById, obstacleNodes, gestureTick])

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
    const next = computeFitViewport(visibleNodes, viewW, viewH)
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

  // ---- 坐标换算 ----
  /**
   * 指针屏幕坐标 → 画布世界坐标。
   *
   * 这里刻意【不】缓存 getBoundingClientRect：手势过程中画布的位置/尺寸可能变化
   * （例如就地编辑器被关掉、三栏宽度微调），用按下那一刻缓存下来的矩形换算，
   * 位移就会被放大 —— 实测"编辑器开着时拖另一个节点"会拖出 3 倍距离。
   */
  const toWorld = useCallback((clientX: number, clientY: number): { x: number; y: number } => {
    const el = svgRef.current
    if (!el) return { x: 0, y: 0 }
    const rect = el.getBoundingClientRect()
    const v = viewRef.current
    return { x: (clientX - rect.left - v.tx) / v.scale, y: (clientY - rect.top - v.ty) / v.scale }
  }, [])

  /** 世界坐标 → 相对容器的屏幕坐标（画框选矩形用） */
  const toScreenLocal = useCallback((p: Pt): Pt => {
    const v = viewRef.current
    return { x: p.x * v.scale + v.tx, y: p.y * v.scale + v.ty }
  }, [])

  /**
   * P2：当前该显示连接点的节点 —— 悬停的那个，或正在拉线时的起点。
   *
   * 拉线过程中继续显示起点连接点，是为了让用户看清"这条线是从哪个点出来的"；
   * 这里直接读 gestureRef：预览线每次移动都会 setState，渲染自然跟着来，
   * 不需要为它再造一份 state（多一份就要多维护一处同步）。
   */
  const portNodeId =
    (gestureRef.current.phase === 'connecting' ? gestureRef.current.connect?.fromId : null) ?? hoverNodeId
  const portNode = portNodeId ? nodesById.get(portNodeId) ?? null : null
  /** P2：选中唯一一条连线时显示它的编辑手柄（折点 + 两端端点） */
  const selectedEdge = selectedIds.length === 1 ? renderEdges.find((e) => e.id === selectedIds[0]) ?? null : null
  const selectedEdgeRoute = selectedEdge ? routeMap.get(selectedEdge.id) ?? [] : []
  /** P2：端点重连预览里"不动的那一端"（拖 from 时它是 to 的锚点，反之亦然） */
  const endpointFixed =
    endpointPreview && selectedEdgeRoute.length >= 2
      ? endpointPreview.end === 'from'
        ? selectedEdgeRoute[selectedEdgeRoute.length - 1]
        : selectedEdgeRoute[0]
      : undefined

  /** 当前可参与吸附的静止节点盒子（排除被拖动的成员与隐藏节点） */
  const snapCandidatesFor = useCallback(
    (dragging: Set<string>): SnapCandidate[] =>
      visibleNodes
        .filter((n) => !dragging.has(n.id))
        .map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h })),
    [visibleNodes]
  )

  /** 执行状态机给出的副作用（状态机本身不碰 store / DOM） */
  const applyEffects = useCallback(
    (fx: GestureEffects): void => {
      if (fx.select) setSelected(fx.select)
      if (fx.clearSelection) setSelected([])
      if (fx.commitHistory) commit()
      if (fx.moveMany) moveMany(fx.moveMany)
      else if (fx.moveNode) moveMany([fx.moveNode])
      if (fx.panTo) {
        setTx(fx.panTo.tx)
        setTy(fx.panTo.ty)
      }
      if (fx.marqueeBox !== undefined) {
        setMarquee(fx.marqueeBox)
        marqueeRef.current = fx.marqueeBox
      }
      if (fx.guides) setGuides(fx.guides)
      // ---- P2：连线编辑 ----
      if (fx.connectPreview !== undefined) setConnectPreview(fx.connectPreview)
      if (fx.endpointPreview !== undefined) setEndpointPreview(fx.endpointPreview)
      if (fx.waypointChange) {
        // 折点逐帧下发：这里写 store 但**不提交历史**（拖折点会调用几十次），
        // 历史由状态机的 commitHistory 副作用在首次移动时提交一次
        useDiagramStore.getState().setEdgeWaypoints(fx.waypointChange.edgeId, fx.waypointChange.waypoints)
      }
      if (fx.connectDrop) {
        // 先解构出来：下面 .find 的回调里 TS 保不住对 fx.connectDrop 的收窄
        const drop = fx.connectDrop
        /**
         * 判断源节点是不是"判断"类型时，必须从 **store 取最新状态**，
         * 不能用闭包里的 nodesById：applyEffects 的依赖数组只有几个稳定的 store action，
         * 它是在首次渲染时创建后就再也不变的 —— 闭包里的 nodesById 停留在第一张图，
         * 拿它查当前图的节点会查不到（于是判断节点该弹的是/否分支被静默跳过）。
         */
        const live = useDiagramStore.getState().getActiveDiagram()
        const from = live.nodes.find((n) => n.id === drop.fromId)
        if (from?.type === 'decision') {
          // 从判断节点拉出的线必须选是/否：复用既有的分支弹窗，
          // 并把落点信息记下来，确认后按原样连到那个连接点
          sourceRef.current = drop.fromId
          pendingDropRef.current = {
            toId: drop.toId,
            toPort: drop.toPort,
            fromPort: drop.fromPort
          }
          setBranchFor(drop.toId)
        } else {
          finishEdgeRef.current(drop.fromId, drop.toId, undefined, {
            fromPort: drop.fromPort,
            toPort: drop.toPort
          })
        }
      }
      if (fx.reconnect) {
        const { edgeId, end, nodeId, port } = fx.reconnect
        // 同上：这里原来写的是闭包里的 kind，而它永远是首次渲染的那个图种（erTotal），
        // 于是"端点重连"在流程图/结构图上会去错误的图里找边、找不到就静默什么都不做 ——
        // 实测表现为"拖了端点，松手后线一动不动"。
        const live = useDiagramStore.getState().getActiveDiagram()
        const cur = live.edges.find((x) => x.id === edgeId)
        if (cur) {
          const patch: Partial<Edge> =
            end === 'from'
              ? { from: nodeId, ports: { from: port, to: cur.ports?.to ?? 'auto' } }
              : { to: nodeId, ports: { from: cur.ports?.from ?? 'auto', to: port } }
          useDiagramStore.getState().updateEdge(edgeId, patch)
        }
      }
      if (fx.dropCopies) {
        // Alt 复制拖动：原件留在原处，这里按"按下位置 + 总增量"再放一份。
        // 副本一律丢掉 sourceKey / groupId：它是用户新造的节点，
        // 保留 sourceKey 会让下次「生成」把它当成生成器管理的节点而覆盖掉。
        const s = useDiagramStore.getState()
        const d = s.diagrams[s.activeKind]
        if (d) {
          const copies: Node[] = []
          for (const c of fx.dropCopies) {
            const src = d.nodes.find((n) => n.id === c.id)
            if (!src) continue
            copies.push({
              ...src,
              id: nanoid(8),
              x: Math.round(c.startX + c.dx),
              y: Math.round(c.startY + c.dy),
              sourceKey: undefined,
              groupId: undefined
            })
          }
          if (copies.length > 0) addNodes(copies, undefined)
        }
      }
    },
    [setSelected, commit, moveMany, addNodes]
  )

  /** 把事件交给状态机，并把产生的效果落到 store / state 上 */
  const dispatchGesture = useCallback(
    (event: GestureEvent): void => {
      const before = gestureRef.current.phase
      const { state, effects } = reduceGesture(gestureRef.current, event)
      gestureRef.current = state
      /**
       * 诊断钩子必须在**状态机迁移的当场**更新。
       *
       * 它原来只在渲染时写一次，而 pointerdown 进入 pendingMarquee 这种"没有副作用"
       * 的迁移不会触发 React 重渲染 —— 于是外部脚本在按下后读到的是上一帧的 idle，
       * 直到下一次 pointermove（setCursor 触发渲染）才变成 marquee。真实交互没问题，
       * 但自动化门禁会把它误判成"按下没有进入 pendingMarquee"。
       */
      ;(window as unknown as Record<string, unknown>).__dsPhase = state.phase
      // 常驻手势日志（诊断用）。排查"某一步之后突然点不动/框选无反应"时，
      // 必须能看到"每一次事件把状态从哪儿带到哪儿"，光看最终状态无法定位断点。
      const log = (globalThis as { __dsGestureLog?: string[] }).__dsGestureLog
      if (log) {
        const keys = Object.keys(effects).filter((k) => (effects as Record<string, unknown>)[k] !== undefined)
        log.push(`${event.type} ${before}->${state.phase}${keys.length ? ' [' + keys.join(',') + ']' : ''}`)
        if (log.length > 200) log.shift()
      }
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
    const world = toWorld(p.clientX, p.clientY)
    const dragging = new Set(gestureRef.current.drag?.members.map((m) => m.id) ?? [])
    /**
     * P2：拖拽连线 / 端点重连时，先算出"指针下面落到谁身上"。
     * 这一步放在调用方而不是状态机里：状态机是纯函数，不认识节点数组与当前缩放。
     */
    const phase = gestureRef.current.phase
    let dropTarget: { nodeId: string; port: PortId } | null | undefined
    if (phase === 'connecting' || phase === 'draggingEndpoint') {
      const radius = PORT_HIT_SCREEN_PX / (viewRef.current.scale || 1)
      dropTarget = resolveDropTarget(visibleNodes, world, radius, 0)
      // 预览阶段就过滤掉"连到自己 / 连到另一头那个节点"的落点，
      // 否则会高亮一个松手也不会生效的目标，用户以为连上了却没连上
      if (dropTarget) {
        const st = gestureRef.current
        const selfId = phase === 'connecting' ? st.connect?.fromId : undefined
        let fixedId: string | undefined
        if (phase === 'draggingEndpoint' && st.edit) {
          const cur = useDiagramStore.getState().diagrams[kind]?.edges.find((x) => x.id === st.edit?.edgeId)
          fixedId = st.edit.end === 'from' ? cur?.to : cur?.from
        }
        if (dropTarget.nodeId === selfId || dropTarget.nodeId === fixedId) dropTarget = null
      }
    }
    dispatchGesture({
      type: 'pointerMove',
      pointer: { clientX: p.clientX, clientY: p.clientY, button: 0, pointerId: gestureRef.current.pointerId ?? -1 },
      scale: viewRef.current.scale,
      world,
      snapCandidates: snapCandidatesFor(dragging),
      snapToGrid: settings.snapToGrid,
      gridSize: settings.gridSize,
      smartGuides: settings.smartGuides,
      dropTarget
    })
  }, [dispatchGesture, toWorld, snapCandidatesFor, settings.snapToGrid, settings.gridSize, settings.smartGuides])

  const onPointerMove = (e: React.PointerEvent): void => {
    const world = toWorld(e.clientX, e.clientY)
    // 指针位置始终更新（标尺指示线、状态栏坐标），但只有手势存在时才排帧改图
    setCursor({ x: e.clientX, y: e.clientY, world })
    if (!isGestureActive(gestureRef.current)) {
      // P2：悬停节点就把它的连接点显示出来（空闲时才更新，手势中不让它跳变）。
      // 用函数式 setState 做等值短路：pointermove 触发极频繁，
      // 不加这层守卫会变成"每移动一像素都调度一次渲染"。
      const hitId = nodeAtPoint(e.clientX, e.clientY)?.id ?? null
      setHoverNodeId((prev) => (prev === hitId ? prev : hitId))
      return
    }
    /**
     * 手势进行中，只认"发起这次手势的那个指针"。
     *
     * 状态机对 pointerMove 本来就有这道过滤，但这里会先把位置写进 pendingRef，
     * 再由 rAF 用**手势自己的 pointerId** 派发（见 flushPointer），等于绕过了那道闸门：
     * 别的指针（第二根手指、另一只鼠标、自动化脚本之外的杂散事件）只要动一下，
     * 就能把正在拖的节点拽到它的位置上去 —— 表现为"拖到一半自己跳走"。
     * 这里补上同一道过滤，与 reduceGesture 里"忽略其它指针串扰"的约定保持一致。
     */
    const ownerId = gestureRef.current.pointerId
    if (ownerId !== null && e.pointerId !== ownerId) return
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
    // 框选松手：按最终矩形算命中。必须在 dispatch 之前算，
    // 因为 dispatch 会清掉 marqueeBox，之后就再也拿不到那个框了。
    //
    // 兜底：marqueeRef 只在 pointermove 产生副作用时更新，若最后一帧的合并刷新
    // 被 rAF 丢掉（窗口被遮挡/节流），这里就用"按下点 + 当前指针"现算一次，
    // 保证"拖出框再松手"一定能选中东西，而不是白框一场。
    const st0 = gestureRef.current
    if (st0.phase === 'marquee' && st0.marquee) {
      const box = marqueeRef.current ?? marqueeBoxOf(st0.marquee.startWorld, st0.marquee.currentWorld)
      // 命中判定用**当前**这张图的实时节点，而不是渲染闭包里的 visibleNodes：
      // endGesture 可能是在若干次重渲染之后才被调用，闭包里的节点数组可能是旧的
      // （切图、生成、撤销之后尤其明显），那样会算出空选区。
      const live = useDiagramStore.getState()
      const liveNodes = live.diagrams[live.activeKind]?.nodes ?? []
      const hit = nodesInMarquee(liveNodes, box)
      const additive = st0.marquee.additive === true
      const base = st0.marquee.base ?? []
      const log = (globalThis as { __dsGestureLog?: string[] }).__dsGestureLog
      if (log) {
        log.push(
          `marqueeCommit box=${[box.x, box.y, box.w, box.h].map((n) => Math.round(n)).join(',')} ` +
            `nodes=${liveNodes.length} hit=${hit.length}`
        )
      }
      setSelected(additive ? [...new Set([...base, ...hit])] : hit)
    }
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
      dragIdsRef.current = new Set()
      // 触发一次重算（nodes 引用没变，用 setState 强制刷新 memo）
      setGestureTick((v) => v + 1)
    } else {
      dragAnchorRef.current = null
      dragIdsRef.current = new Set()
    }
    setGuides([])
  }
  // 让 window 上的兜底监听始终能调到最新实现
  endGestureRef.current = () => endGesture()

  // 窗口失焦 / 指针被系统抢走时必须回到 idle，
  // 否则会"卡在拖动中"——之后所有点击都被当成继续拖动，看起来就是再也拖不动了。
  useEffect(() => {
    const reset = (): void => {
      dropRef.current = null
      if (!isGestureActive(gestureRef.current)) return
      dispatchGesture({ type: 'blur' })
      dragAnchorRef.current = null
      dragIdsRef.current = new Set()
      setGuides([])
      setMarquee(null)
      marqueeRef.current = null
    }
    window.addEventListener('blur', reset)
    return () => window.removeEventListener('blur', reset)
  }, [dispatchGesture])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  /**
   * 指针抬起/取消的兜底收尾。
   *
   * 为什么不能只依赖 <svg> 上的 onPointerUp：如果这次 pointerdown 之后窗口失焦、
   * 或者指针在画布外松开（我们刻意不做全局 pointer capture 的那些路径），
   * 抬起的那个事件就不会落到 svg 上，状态机会永远停在 pendingMarquee/pendingDrag。
   * 后果是**之后所有手势都被忽略**：点不动、框选没反应、拖拽彻底失效 ——
   * 用户看起来就是"画布突然坏了，重启才好"。实测确实复现过这个状态残留。
   *
   * 这里在 window 上监听（捕获阶段），只要还有手势在进行就补一次收尾；
   * 状态机本身对"已经 idle"的事件是空操作，重复调用安全。
   */
  useEffect(() => {
    const finish = (e: PointerEvent): void => {
      if (!isGestureActive(gestureRef.current)) return
      // 同上：只收拾"发起手势的那个指针"抬起/取消的情况。
      // 否则多指操作时第二根手指抬起，会把第一根手指正在进行的拖动/框选直接掐断。
      const ownerId = gestureRef.current.pointerId
      if (ownerId !== null && e.pointerId !== ownerId) return
      endGestureRef.current()
    }
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    return () => {
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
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

  /** 小地图点击跳转：把该世界坐标移到视口中心 */
  const jumpTo = useCallback((worldX: number, worldY: number): void => {
    const rect = svgRef.current?.getBoundingClientRect()
    const v = viewRef.current
    applyViewport({
      scale: v.scale,
      tx: (rect?.width ?? 0) / 2 - worldX * v.scale,
      ty: (rect?.height ?? 0) / 2 - worldY * v.scale
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * P2：命中某个节点的连接点。
   *
   * 用几何距离判定，而不是给连接点小圆加 DOM 命中 —— 小圆是装饰元素
   * （pointerEvents: none），而且它压在节点矩形的边上，一半在框外；
   * 靠 DOM 命中会出现"点在圆上却没反应"。半径按屏幕像素换算是为了让缩放后手感一致。
   */
  const findPortAt = useCallback(
    (world: Pt): { node: Node; port: PortId } | null => {
      const radius = PORT_HIT_SCREEN_PX / (viewRef.current.scale || 1)
      // 从后往前：后画的节点在上面，重叠时应当优先命中它
      for (let i = visibleNodes.length - 1; i >= 0; i--) {
        const port = nearestPort(visibleNodes[i], world, radius)
        if (port) return { node: visibleNodes[i], port }
      }
      return null
    },
    [visibleNodes]
  )

  /**
   * P2：抓住连线的折点。
   * Alt 点击 = 删掉这个折点（右键菜单里也有"清除折点"，这里给的是顺手操作）。
   */
  const startWaypointDrag = (e: React.PointerEvent, edge: Edge, index: number): void => {
    e.stopPropagation()
    if (e.button !== 0) return
    const wps = edge.waypoints ?? []
    if (e.altKey) {
      const next = removeWaypoint(wps, index)
      useDiagramStore.getState().updateEdge(edge.id, { waypoints: next.length > 0 ? next : undefined })
      setHint('已删除折点')
      return
    }
    const world = toWorld(e.clientX, e.clientY)
    dispatchGesture({
      type: 'pointerDown',
      pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
      node: null,
      scale: viewRef.current.scale,
      tx: viewRef.current.tx,
      ty: viewRef.current.ty,
      world,
      forcePan: false,
      // 快照交给状态机：每帧以它为准改第 index 个点，不会逐帧累加漂移
      waypointDrag: { edgeId: edge.id, index, waypoints: wps, current: world }
    })
  }

  /** P2：抓住连线的端点，拖到别的节点上重连 */
  const startEndpointDrag = (e: React.PointerEvent, edge: Edge, end: 'from' | 'to'): void => {
    e.stopPropagation()
    if (e.button !== 0) return
    const route = routeMap.get(edge.id) ?? []
    if (route.length < 2) return
    const world = toWorld(e.clientX, e.clientY)
    dispatchGesture({
      type: 'pointerDown',
      pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
      node: null,
      scale: viewRef.current.scale,
      tx: viewRef.current.tx,
      ty: viewRef.current.ty,
      world,
      forcePan: false,
      endpointDrag: {
        edgeId: edge.id,
        end,
        // 预览线要从"另一端"画出来，用户才能看见自己在改哪一头
        otherAnchor: end === 'from' ? route[route.length - 1] : route[0],
        current: world
      }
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
        world: toWorld(e.clientX, e.clientY),
        forcePan: true
      })
      return
    }
    if (e.button !== 0) return
    /**
     * P2：按在连接点上 = 从这里拉一条新线。
     * 这一步必须排在"拖动节点"之前：连接点就在节点边上，
     * 否则用户永远只能拖动节点、拉不出线。
     */
    if (!connecting) {
      const downWorld = toWorld(e.clientX, e.clientY)
      const portHit = findPortAt(downWorld)
      if (portHit) {
        dispatchGesture({
          type: 'pointerDown',
          pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
          node: null,
          scale: viewRef.current.scale,
          tx: viewRef.current.tx,
          ty: viewRef.current.ty,
          world: downWorld,
          forcePan: false,
          connectStart: {
            fromId: portHit.node.id,
            fromPort: portHit.port,
            fromAnchor: portAnchor(portHit.node, portHit.port)
          }
        })
        return
      }
    }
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
    // 关掉就地编辑器时顺手让输入框失焦，避免它继续吞掉后续点击
    if (editingId !== null) {
      const active = document.activeElement
      if (active instanceof HTMLTextAreaElement) active.blur()
    }
    setEditingId(null)

    // 格式刷：有笔在手时，点节点 = 把样式刷上去（不进拖动）
    if (brush) {
      setNodeStyle([node.id], brush)
      setHint('已应用样式')
      return
    }

    // 从 store 取节点最新位置（闭包里的 node 可能来自上一次渲染）
    const fresh = useDiagramStore.getState().diagrams[kind]?.nodes.find((n) => n.id === node.id)
    const startX = fresh?.x ?? node.x
    const startY = fresh?.y ?? node.y

    // 固定布局 / 锁定：只允许选中，不进入拖动
    if (settings.fixedLayout || node.locked) {
      dispatchGesture({
        type: 'pointerDown',
        pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
        node: { id: node.id, x: startX, y: startY },
        scale: viewRef.current.scale,
        tx: viewRef.current.tx,
        ty: viewRef.current.ty,
        world: toWorld(e.clientX, e.clientY),
        forcePan: false,
        dragDisabled: true
      })
      return
    }

    const additive = e.shiftKey || e.ctrlKey || e.metaKey
    /**
     * 多选拖动：按下已选中的节点时，整组一起拖。
     * 注意"已在选中集里"就保留整个选区 —— 否则用户刚框选 5 个、
     * 一按下去就变成单选，整组拖动根本无从发生。
     */
    const inSelection = selectedSet.has(node.id)
    let members: DragMember[]
    if (inSelection && selectedIds.length > 1) {
      members = selectedIds
        .map((id) => nodesById.get(id))
        .filter((n): n is Node => !!n && !n.locked)
        .map((n) => ({ id: n.id, startX: n.x, startY: n.y }))
    } else {
      members = [{ id: node.id, startX, startY }]
    }

    dispatchGesture({
      type: 'pointerDown',
      pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
      node: { id: node.id, x: startX, y: startY },
      scale: viewRef.current.scale,
      tx: viewRef.current.tx,
      ty: viewRef.current.ty,
      world: toWorld(e.clientX, e.clientY),
      forcePan: false,
      dragMembers: members,
      selectedBefore: selectedIds,
      altKey: e.altKey,
      additive,
      blankDragPan: settings.blankDragPan
    })
    // 拖拽快路径的锚点：记下当前节点/边集合，帧内只重算相关边
    dragAnchorRef.current = { id: node.id, nodes: diagram.nodes, edges: diagram.edges }
    dragIdsRef.current = new Set(members.map((m) => m.id))
  }

  /**
   * 建立一条连线。
   *
   * `drop` 是 P2 拖拽连线的落点（两端各自的连接点）：从连接点拉出来的线要钉在那个
   * 连接点上，而不是退回"朝对面求边界交点"。手绘连线一律带箭头 —— 流程图的连线
   * 没有箭头就不成立（v0.8 之前只有虚线才挂 marker-end，实线连线根本没有箭头）。
   */
  const finishEdge = (
    fromId: string,
    toId: string,
    branch: string | undefined,
    drop?: { fromPort: PortId; toPort: PortId }
  ): void => {
    const edge: Edge = {
      id: nanoid(8),
      from: fromId,
      to: toId,
      branch,
      label: branch,
      direction: { from: connectDirs.from, to: connectDirs.to },
      arrow: 'end',
      ...(drop ? { ports: { from: drop.fromPort, to: drop.toPort } } : {})
    }
    addEdge(edge)
  }
  finishEdgeRef.current = finishEdge

  // ---- 画布空白 pointerdown ----
  const onCanvasDown = (e: React.PointerEvent): void => {
    if (connecting) {
      setConnectingFrom(null)
      onConnectingChange(false)
      return
    }
    if (e.button !== 0 && e.button !== 1) return
    setEditingId(null)
    setMenu(null)

    /**
     * P2：空白按下的位置可能正好压在"贴在节点边上的连接点"（小圆一半在框外），
     * 这时应当开始拉线，而不是开始框选 —— 否则贴着边的那半个连接点永远按不到。
     */
    if (e.button === 0 && !spaceRef.current && !pendingShape) {
      const portHit = findPortAt(toWorld(e.clientX, e.clientY))
      if (portHit) {
        dispatchGesture({
          type: 'pointerDown',
          pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
          node: null,
          scale: viewRef.current.scale,
          tx: viewRef.current.tx,
          ty: viewRef.current.ty,
          world: toWorld(e.clientX, e.clientY),
          forcePan: false,
          connectStart: {
            fromId: portHit.node.id,
            fromPort: portHit.port,
            fromAnchor: portAnchor(portHit.node, portHit.port)
          }
        })
        return
      }
    }

    // 图形库"待放置"：空白处点一下就落位，不进手势状态机（不需要拖动语义）
    if (pendingShape && e.button === 0 && !spaceRef.current) {
      const w = toWorld(e.clientX, e.clientY)
      const node = makeNode(pendingShape, w.x, w.y, nanoid(8))
      addNode(node)
      setSelected([node.id])
      setHint(`已放置「${pendingShape.label}」`)
      onShapePlaced?.()
      return
    }

    dispatchGesture({
      type: 'pointerDown',
      pointer: { clientX: e.clientX, clientY: e.clientY, button: e.button, pointerId: e.pointerId },
      node: null,
      scale: viewRef.current.scale,
      tx: viewRef.current.tx,
      ty: viewRef.current.ty,
      world: toWorld(e.clientX, e.clientY),
      // 空格/中键 → 直接进入平移
      forcePan: spaceRef.current || e.button === 1,
      selectedBefore: selectedIds,
      additive: e.shiftKey || e.ctrlKey || e.metaKey,
      blankDragPan: settings.blankDragPan
    })
  }

  // ---- 双击：节点改字 / 空白处新建节点 ----
  const onNodeDoubleClick = (e: React.MouseEvent, node: Node): void => {
    e.stopPropagation()
    if (node.locked) {
      setHint('该节点已锁定，先在右键菜单里解锁')
      return
    }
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
   * 矩形之外的（角色名画在小人下方），只按矩形判定会漏掉它们。
   */
  const nodeAtPoint = useCallback(
    (clientX: number, clientY: number): Node | null => {
      const p = toWorld(clientX, clientY)
      // 与渲染顺序相反（后画的在上面），先命中上层节点
      const renderOrder = sortByZ(visibleNodes.filter((n) => !n.hidden))
      for (let i = renderOrder.length - 1; i >= 0; i--) {
        const n = renderOrder[i]
        const box = nodeHitBox(n, settings.fontSize)
        if (p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h) return n
      }
      return null
    },
    [visibleNodes, toWorld, settings.fontSize]
  )

  const onCanvasDoubleClick = (e: React.MouseEvent): void => {
    // 待放置形状时，双击应该当作"放一个"而不是新建默认节点
    if (pendingShape) return
    // 优先按事件目标找节点（文字节点没有图形，只能靠这个路径）
    const nodeId = findAttr(e, 'data-node-id')
    if (nodeId) {
      const node = nodesById.get(nodeId)
      if (node) {
        onNodeDoubleClick(e, node)
        return
      }
    }
    /**
     * 双击连线 = 在点击处加一个折点（P2）。
     *
     * 旧实现是"什么都不做"（只为了防止在连线上凭空生成节点）。
     * 加折点是"折线走线可完全手绘"的入口：双击一下就把自动路由固化成可编辑的折点，
     * 之后每个折点都能拖，Alt 点击可删。
     */
    const edgeId = findAttr(e, 'data-edge-id')
    if (edgeId) {
      const route = routeMap.get(edgeId) ?? []
      if (route.length >= 2) {
        const waypoints = insertWaypointOnRoute(route, toWorld(e.clientX, e.clientY))
        useDiagramStore.getState().updateEdge(edgeId, { waypoints })
        setSelected([edgeId])
        setHint('已加折点：拖动折点改走线，Alt 点击折点可删除')
      }
      return
    }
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
   * 右键菜单：把 P1 的新能力都做成可见入口。
   * 右键在绘图工具里是最高频的入口，比记快捷键可靠得多。
   */
  const onContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    const nodeId = findAttr(e, 'data-node-id')
    const edgeId = findAttr(e, 'data-edge-id')
    if (nodeId && !selectedSet.has(nodeId)) setSelected([nodeId])
    if (edgeId && !nodeId) setSelected([edgeId])
    setMenu({ x: e.clientX, y: e.clientY, nodeId, edgeId })
  }

  const onCanvasPointerDown = (e: React.PointerEvent): void => {
    // 阻止浏览器默认行为，否则在 SVG 上拖拽会退化成原生 HTML5 拖拽/文本选择：
    // 光标变成"禁止"、拖出半透明虚影、松手回弹，自定义拖拽完全失效。
    e.preventDefault()
    // 指针捕获：拖拽/平移中指针移出画布也不会丢事件（旧实现会中断拖拽）
    try {
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    } catch {
      /* 某些环境不支持捕获，退化为普通事件流 */
    }
    // 右键交给 onContextMenu，不必在这里处理
    if (e.button === 2) return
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
   *
   * 注意 ① 一开始把范围限定在画布容器内，否则图形库面板的指针拖拽也会被吃掉。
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

  /* ---------------- 键盘：P1 补全 ---------------- */
  useEffect(() => {
    const isTyping = (t: EventTarget | null): boolean => {
      const tag = (t as HTMLElement | null)?.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    }

    const nudge = (dx: number, dy: number): void => {
      const st = useDiagramStore.getState()
      const d = st.getActiveDiagram()
      const picked = d.nodes.filter((n) => st.selectedIds.includes(n.id) && !n.locked)
      if (picked.length === 0) return
      st.commit()
      st.moveMany(picked.map((n) => ({ id: n.id, x: n.x + dx, y: n.y + dy })))
    }

    /**
     * Tab：在选中的节点之间轮换。
     * 重叠的节点（后画的在上面）往往点不到下面那个，Tab 是唯一可靠的换选方式。
     */
    const cycleSelection = (back: boolean): void => {
      const st = useDiagramStore.getState()
      const d = st.getActiveDiagram()
      const order = sortByZ(d.nodes.filter((n) => !n.hidden))
      if (order.length === 0) return
      const cur = st.selectedIds[0]
      const idx = cur ? order.findIndex((n) => n.id === cur) : -1
      const nextIdx = back
        ? (idx - 1 + order.length) % order.length
        : (idx + 1) % order.length
      st.setSelected([order[nextIdx].id])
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
        if (key === 'c') {
          e.preventDefault()
          copySelection(false)
          setHint('已复制')
          return
        }
        if (key === 'x') {
          e.preventDefault()
          copySelection(true)
          setHint('已剪切')
          return
        }
        if (key === 'v') {
          e.preventDefault()
          const ids = paste()
          if (ids.length > 0) setHint(`已粘贴 ${ids.length} 个节点`)
          return
        }
        if (key === 'd') {
          e.preventDefault()
          const ids = duplicateSelection()
          if (ids.length > 0) setHint(`已复制 ${ids.length} 个节点`)
          return
        }
        if (key === 'a') {
          e.preventDefault()
          selectAll()
          return
        }
        if (key === 'g') {
          e.preventDefault()
          if (e.shiftKey) ungroup()
          else groupNodes()
          return
        }
      }
      if (isTyping(e.target)) return

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) {
        e.preventDefault()
        const st = useDiagramStore.getState()
        // 锁定节点删不掉：锁定就是为了防误删
        const deletable = selectedIds.filter((id) => {
          const n = st.getActiveDiagram().nodes.find((x) => x.id === id)
          return !n || !n.locked
        })
        if (deletable.length > 0) {
          removeItems(deletable)
          setSelected([])
        } else {
          setHint('选中的节点已锁定，无法删除')
        }
        return
      }
      if (e.key === 'Escape') {
        setEditingId(null)
        setConnectingFrom(null)
        onConnectingChange(false)
        setBranchFor(null)
        setMenu(null)
        if (brush) {
          setBrush(null)
          setHint('已退出格式刷')
        }
        setSelected([])
        return
      }
      if (e.key === 'F2' && selectedIds.length === 1) {
        e.preventDefault()
        setEditingId(selectedIds[0])
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        cycleSelection(e.shiftKey)
        return
      }
      // 方向键微移：Shift 走大步。重叠节点被"挪开一点"时最常用。
      if (e.key.startsWith('Arrow') && selectedIds.length > 0) {
        e.preventDefault()
        const step = e.shiftKey ? NUDGE_BIG : NUDGE_SMALL
        if (e.key === 'ArrowLeft') nudge(-step, 0)
        else if (e.key === 'ArrowRight') nudge(step, 0)
        else if (e.key === 'ArrowUp') nudge(0, -step)
        else if (e.key === 'ArrowDown') nudge(0, step)
        return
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
  }, [
    selectedIds,
    removeItems,
    setSelected,
    onConnectingChange,
    undo,
    redo,
    copySelection,
    paste,
    duplicateSelection,
    selectAll,
    groupNodes,
    ungroup,
    brush
  ])

  // 提示 2.4 秒后自动消失
  useEffect(() => {
    if (!hint) return
    const t = window.setTimeout(() => setHint(null), 2400)
    return () => window.clearTimeout(t)
  }, [hint])

  /** 组合选中项时，顺手把选区扩展到整组（组合后立刻能被当成一个整体） */
  useEffect(() => {
    expandSelection()
    // 只在选中集变化时收敛一次，避免每次渲染都跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds.length])

  /* ---------------- 图形库拖放：落到画布 ---------------- */
  const onLibDragStart = useCallback(
    (def: ShapeDef, e: React.PointerEvent) => {
      libDragRef.current = { def, moved: false }
      const startX = e.clientX
      const startY = e.clientY
      const move = (ev: PointerEvent): void => {
        if (!libDragRef.current) return
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) libDragRef.current.moved = true
      }
      const up = (ev: PointerEvent): void => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        const drag = libDragRef.current
        libDragRef.current = null
        if (!drag?.moved) return
        // 落点在画布容器内才创建 —— 拖回面板/工具栏上是"取消"
        const root = containerRef.current
        if (!root) return
        const r = root.getBoundingClientRect()
        if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return
        const w = toWorld(ev.clientX, ev.clientY)
        const node = makeNode(drag.def, w.x, w.y, nanoid(8))
        addNode(node)
        setSelected([node.id])
        setHint(`已添加「${drag.def.label}」`)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    },
    [addNode, toWorld, setSelected]
  )

  /** 给外部（App）用：让图形库把拖拽起点接到画布 */
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__dsShapeDrop = onLibDragStart
  }, [onLibDragStart])

  /* ---------------- 右键菜单项 ---------------- */
  const menuItems = useMemo((): MenuAction[] => {
    if (!menu) return []
    const hasNode = !!menu.nodeId
    const multi = selectedIds.length > 1
    const target = menu.nodeId ? nodesById.get(menu.nodeId) : undefined
    if (!hasNode) {
      return [
        { id: 'paste', label: '粘贴', shortcut: 'Ctrl+V', disabled: !useDiagramStore.getState().clipboard, onPick: () => paste() },
        { id: 'selectAll', label: '全选', shortcut: 'Ctrl+A', onPick: () => selectAll() },
        {
          id: 'resetView',
          label: '适应窗口',
          dividerBefore: true,
          onPick: () => {
            const rect = svgRef.current?.getBoundingClientRect()
            const next = computeFitViewport(
              useDiagramStore.getState().getActiveDiagram().nodes,
              rect?.width ?? 0,
              rect?.height ?? 0
            )
            applyViewport(next)
          }
        }
      ]
    }
    if (menu.edgeId && !menu.nodeId) {
      const eid = menu.edgeId
      const menuEdge = diagram.edges.find((x) => x.id === eid)
      const setEdge = (patch: Partial<Edge>): void => useDiagramStore.getState().updateEdge(eid, patch)
      return [
        { id: 'deleteEdge', label: '删除连线', danger: true, onPick: () => removeItems([eid]) },
        {
          id: 'routeOrtho',
          label: '折线（绕开节点）',
          dividerBefore: true,
          onPick: () => setEdge({ routing: 'orthogonal' })
        },
        {
          id: 'routeStraight',
          label: '直线',
          onPick: () => setEdge({ routing: 'straight' })
        },
        {
          id: 'routeCurved',
          label: '曲线',
          onPick: () => setEdge({ routing: 'curved' })
        },
        // ---- P2：线型 ----
        {
          id: 'lineSolid',
          label: '实线',
          dividerBefore: true,
          onPick: () => setEdge({ lineStyle: 'solid' })
        },
        { id: 'lineDashed', label: '虚线', onPick: () => setEdge({ lineStyle: 'dashed' }) },
        // ---- P2：箭头 ----
        { id: 'arrowEnd', label: '箭头：单向', dividerBefore: true, onPick: () => setEdge({ arrow: 'end' }) },
        { id: 'arrowBoth', label: '箭头：双向', onPick: () => setEdge({ arrow: 'both' }) },
        { id: 'arrowNone', label: '箭头：无', onPick: () => setEdge({ arrow: 'none' }) },
        // ---- P2：折点 ----
        {
          id: 'clearWaypoints',
          label: '清除折点（回到自动走线）',
          dividerBefore: true,
          disabled: !menuEdge?.waypoints?.length,
          onPick: () => setEdge({ waypoints: undefined })
        }
      ]
    }
    return [
      { id: 'edit', label: '编辑文字', shortcut: 'F2', disabled: multi, onPick: () => menu.nodeId && setEditingId(menu.nodeId) },
      {
        id: 'copy',
        label: '复制',
        shortcut: 'Ctrl+C',
        dividerBefore: true,
        onPick: () => copySelection(false)
      },
      { id: 'duplicate', label: '原地复制', shortcut: 'Ctrl+D', onPick: () => duplicateSelection() },
      { id: 'delete', label: '删除', shortcut: 'Delete', danger: true, onPick: () => removeItems(selectedIds) },
      {
        id: 'group',
        label: '组合',
        shortcut: 'Ctrl+G',
        dividerBefore: true,
        disabled: !multi,
        onPick: () => groupNodes()
      },
      { id: 'ungroup', label: '解除组合', shortcut: 'Ctrl+Shift+G', disabled: !multi, onPick: () => ungroup() },
      { id: 'front', label: '置于顶层', dividerBefore: true, onPick: () => order('front') },
      { id: 'forward', label: '上移一层', onPick: () => order('forward') },
      { id: 'backward', label: '下移一层', onPick: () => order('backward') },
      { id: 'back', label: '置于底层', onPick: () => order('back') },
      {
        id: 'lock',
        label: target?.locked ? '解锁' : '锁定',
        dividerBefore: true,
        onPick: () => patchNodes(selectedIds, { locked: !target?.locked })
      },
      {
        id: 'hide',
        label: '隐藏',
        disabled: multi,
        onPick: () => menu.nodeId && patchNodes([menu.nodeId], { hidden: true })
      },
      {
        id: 'brush',
        label: '复制样式（格式刷）',
        dividerBefore: true,
        onPick: () => {
          const src = target ?? nodesById.get(selectedIds[0] ?? '')
          setBrush(src?.style ?? {})
          setHint('格式刷已就绪：点其它节点即可套用，Esc 退出')
        }
      },
      {
        id: 'clearStyle',
        label: '恢复主题样式',
        disabled: !target?.style,
        onPick: () => setNodeStyle(selectedIds, null)
      }
    ]
  }, [
    menu,
    selectedIds,
    nodesById,
    paste,
    selectAll,
    removeItems,
    copySelection,
    duplicateSelection,
    groupNodes,
    ungroup,
    order,
    patchNodes,
    setNodeStyle,
    applyViewport
  ])

  /** 视口在世界坐标里的矩形（小地图用） */
  const viewBoxWorld = useMemo((): Box => {
    return { x: -tx / scale, y: -ty / scale, w: canvasSize.w / scale, h: canvasSize.h / scale }
  }, [tx, ty, scale, canvasSize.w, canvasSize.h])

  const drawNodes = useMemo(() => sortByZ(visibleNodes), [visibleNodes])

  /** 至少 3 个才谈得上"等距分布" */
  const selectedCount = selectedIds.filter((id) => nodesById.has(id)).length

  return (
    <div
      ref={containerRef}
      data-draggable="false"
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: skin.canvasBg }}
    >
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        style={{
          display: 'block',
          cursor: connecting
            ? 'crosshair'
            : brush
              ? 'copy'
              : pendingShape
                ? 'cell'
                : spaceDown
                  ? 'grab'
                  : 'default'
        }}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onDoubleClick={onCanvasDoubleClick}
        onDragStart={onDragStart}
        onContextMenu={onContextMenu}
        onPointerLeave={() => setCursor(null)}
      >
        <defs>
          <marker id="arrowhead" markerWidth="7.5" markerHeight="6" refX="7.2" refY="3" orient="auto">
            <path d="M0,0.7 L7.5,3 L0,5.3 Z" fill={skin.edge} />
          </marker>
          {/* 选中态用另一套箭头：marker 不会继承 stroke 颜色，只能按颜色各备一份 */}
          <marker id="arrowheadSel" markerWidth="7.5" markerHeight="6" refX="7.2" refY="3" orient="auto">
            <path d="M0,0.7 L7.5,3 L0,5.3 Z" fill={skin.selection} />
          </marker>
          {/* 起点箭头（双向/反向）：镜像的三角，方向与终点箭头相反 */}
          <marker id="arrowtail" markerWidth="7.5" markerHeight="6" refX="0" refY="3" orient="auto">
            <path d="M7.5,0.7 L0,3 L7.5,5.3 Z" fill={skin.edge} />
          </marker>
          <marker id="arrowtailSel" markerWidth="7.5" markerHeight="6" refX="0" refY="3" orient="auto">
            <path d="M7.5,0.7 L0,3 L7.5,5.3 Z" fill={skin.selection} />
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
              stroke={skin.grid}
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
          {/* 节点层（按 zIndex 绘制） */}
          {drawNodes.map((node) => (
            <NodeShape
              key={node.id}
              node={node}
              settings={settings}
              selected={selectedSet.has(node.id)}
              editing={editingId === node.id}
            />
          ))}
          {/* 锁定标记：右下角一把"锁"，让人一眼看出为什么拖不动 */}
          {drawNodes
            .filter((n) => n.locked)
            .map((n) => (
              <g key={`lock-${n.id}`} pointerEvents="none" transform={`translate(${n.x + n.w - 9}, ${n.y + n.h - 9})`}>
                <rect x={-6} y={-6} width={12} height={12} rx={3} fill="rgba(255,255,255,0.9)" stroke="#94a3b8" strokeWidth={0.8} />
                <path d="M -2 -1 L -2 -3 A 2 2 0 0 1 2 -3 L 2 -1" fill="none" stroke="#64748b" strokeWidth={1.1} />
                <rect x={-2.6} y={-1} width={5.2} height={4} rx={0.8} fill="#64748b" />
              </g>
            ))}
          {/* 吸附参考线（世界坐标，线宽按缩放反向补偿，屏幕上始终是 1px） */}
          {guides.map((g, i) =>
            g.axis === 'x' ? (
              <line
                key={`gx-${i}`}
                data-guide="x"
                x1={g.pos}
                y1={g.from}
                x2={g.pos}
                y2={g.to}
                stroke="#f43f5e"
                strokeWidth={1 / scale}
                strokeDasharray={`${4 / scale} ${3 / scale}`}
                pointerEvents="none"
              />
            ) : (
              <line
                key={`gy-${i}`}
                data-guide="y"
                x1={g.from}
                y1={g.pos}
                x2={g.to}
                y2={g.pos}
                stroke="#f43f5e"
                strokeWidth={1 / scale}
                strokeDasharray={`${4 / scale} ${3 / scale}`}
                pointerEvents="none"
              />
            )
          )}
          {/* P2：连接点 —— 悬停的节点上显示 4 个"从这里拉线"的小圆 */}
          {portNode && (
            <g data-ports={portNode.id}>
              {PORTS.map((p) => {
                const a = portAnchor(portNode, p)
                const active = connectPreview?.target?.nodeId === portNode.id && connectPreview?.target?.port === p
                return (
                  <circle
                    key={p}
                    data-port={p}
                    cx={a.x}
                    cy={a.y}
                    r={(active ? 6.5 : 4.5) / scale}
                    fill={active ? '#1a73e8' : '#ffffff'}
                    stroke="#1a73e8"
                    strokeWidth={1.6 / scale}
                    // 装饰元素：命中判定由 findPortAt 按几何距离做（小圆一半在节点框外，
                    // 靠 DOM 命中会出现"点在圆上却没反应"）
                    pointerEvents="none"
                  />
                )
              })}
            </g>
          )}
          {/* P2：连线编辑手柄 —— 选中一条连线时出现，拖折点改走线、拖端点换节点 */}
          {selectedEdge && selectedEdgeRoute.length >= 2 && (
            <g data-edge-handles={selectedEdge.id}>
              {(['from', 'to'] as const).map((end) => {
                const p = end === 'from' ? selectedEdgeRoute[0] : selectedEdgeRoute[selectedEdgeRoute.length - 1]
                return (
                  <circle
                    key={end}
                    data-edge-handle={end}
                    cx={p.x}
                    cy={p.y}
                    r={5 / scale}
                    fill="#ffffff"
                    stroke="#1a73e8"
                    strokeWidth={2 / scale}
                    style={{ cursor: 'crosshair' }}
                    onPointerDown={(ev) => startEndpointDrag(ev, selectedEdge, end)}
                  />
                )
              })}
              {(selectedEdge.waypoints ?? []).map((p, i) => (
                <circle
                  key={`wp-${i}`}
                  data-edge-handle="waypoint"
                  data-waypoint-index={i}
                  cx={p.x}
                  cy={p.y}
                  r={4.5 / scale}
                  fill="#1a73e8"
                  stroke="#ffffff"
                  strokeWidth={1.5 / scale}
                  style={{ cursor: 'move' }}
                  onPointerDown={(ev) => startWaypointDrag(ev, selectedEdge, i)}
                />
              ))}
            </g>
          )}
          {/* P2：拉线预览 —— 虚线跟着指针走，落在有效目标上时高亮 */}
          {connectPreview && (
            <line
              data-connect-preview="true"
              x1={connectPreview.from.x}
              y1={connectPreview.from.y}
              x2={connectPreview.to.x}
              y2={connectPreview.to.y}
              stroke={connectPreview.target ? '#1a73e8' : '#94a3b8'}
              strokeWidth={1.8 / scale}
              strokeDasharray={`${6 / scale} ${4 / scale}`}
              pointerEvents="none"
            />
          )}
          {/* P2：端点重连预览 */}
          {endpointPreview && (
            <line
              data-endpoint-preview="true"
              x1={endpointFixed?.x ?? endpointPreview.to.x}
              y1={endpointFixed?.y ?? endpointPreview.to.y}
              x2={endpointPreview.to.x}
              y2={endpointPreview.to.y}
              stroke="#1a73e8"
              strokeWidth={1.8 / scale}
              strokeDasharray={`${6 / scale} ${4 / scale}`}
              pointerEvents="none"
            />
          )}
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

      {/* 框选矩形：DOM 浮层（世界坐标 → 屏幕坐标由 toScreenLocal 换算） */}
      {marquee && (
        <div
          data-marquee="true"
          style={{
            position: 'absolute',
            left: toScreenLocal({ x: marquee.x, y: marquee.y }).x,
            top: toScreenLocal({ x: marquee.x, y: marquee.y }).y,
            width: marquee.w * scale,
            height: marquee.h * scale,
            border: '1px solid #1a73e8',
            background: 'rgba(26,115,232,0.08)',
            pointerEvents: 'none',
            zIndex: 12
          }}
        />
      )}

      {/* 标尺：尺寸来自 ResizeObserver，避免在渲染函数里反复读 getBoundingClientRect */}
      {settings.showRuler && (
        <Ruler
          originX={tx}
          originY={ty}
          scale={scale}
          width={canvasSize.w}
          height={canvasSize.h}
          cursor={
            cursor
              ? {
                  x: cursor.x - (svgRef.current?.getBoundingClientRect().left ?? 0),
                  y: cursor.y - (svgRef.current?.getBoundingClientRect().top ?? 0)
                }
              : null
          }
        />
      )}

      {/* 双击编辑浮层（DOM 层，需叠加视口变换 tx/ty） */}
      {editingId && nodesById.get(editingId) && (
        <InlineEditor
          node={nodesById.get(editingId)!}
          scale={scale}
          tx={tx}
          ty={ty}
          fontFamily={FONT_FAMILIES[settings.fontFamily]}
          fontSize={settings.fontSize}
          onSave={(label) => saveEdit(editingId, label)}
          onCancel={() => setEditingId(null)}
        />
      )}

      {/* 对齐工具条：选中 ≥2 个才出现 */}
      <AlignToolbar count={selectedCount} canDistribute={selectedCount >= 3} onAlign={align} onDistribute={distribute} />

      {/* 小地图 */}
      {settings.showMinimap && (
        <Minimap
          nodes={drawNodes}
          view={viewBoxWorld}
          onJump={jumpTo}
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
            或从左侧「图形库」挑一个形状放到画布上
            <br />
            也可以直接双击画布空白处手工新建节点
          </div>
        </div>
      )}

      {/* 状态提示条 */}
      {(connecting || brush || pendingShape) && (
        <div style={tipStyle}>
          {connecting
            ? connectingFrom === null
              ? '请点击第一个节点（判断节点将弹出分支选择）'
              : '请点击目标节点完成连线（点空白处取消）'
            : brush
              ? '格式刷：点击目标节点套用样式（Esc 退出）'
              : `图形库：在画布上点一下放置「${pendingShape?.label ?? ''}」（Esc 取消）`}
        </div>
      )}

      {/* 轻量操作反馈（复制/粘贴/放置…） */}
      {hint && <div style={hintStyle}>{hint}</div>}

      {/* 判断分支弹窗 */}
      {branchFor && connectingFrom === null && nodesById.get(branchFor) && (
        <BranchDialog
          nodeLabel={nodesById.get(branchFor)!.label}
          onConfirm={(branch) => {
            // branchFor 为目标节点；源节点记录在 sourceRef
            const src = sourceRef.current
            if (src) {
              // P2：从连接点拖出来的线要按原落点连上（两端端口都记在 pendingDropRef）
              const drop = pendingDropRef.current
              finishEdge(src, branchFor, branch, drop ? { fromPort: drop.fromPort, toPort: drop.toPort } : undefined)
            }
            sourceRef.current = null
            pendingDropRef.current = null
            setBranchFor(null)
          }}
          onCancel={() => {
            sourceRef.current = null
            pendingDropRef.current = null
            setBranchFor(null)
          }}
        />
      )}

      {/* 右键菜单 */}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}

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

      {/* 坐标读数：有标尺时最有用 */}
      {settings.showRuler && cursor && (
        <div style={coordStyle}>
          {Math.round(cursor.world.x)}, {Math.round(cursor.world.y)}
        </div>
      )}
    </div>
  )
}

/** 画布可视区尺寸（标尺/小地图用）。放进 state 是为了让尺寸变化能被 React 感知 */
function useCanvasSize(ref: React.RefObject<HTMLElement>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = (): void => {
      const r = el.getBoundingClientRect()
      setSize((prev) => (Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5 ? prev : { w: r.width, h: r.height }))
    }
    update()
    // 三栏宽度可拖、窗口可缩放，画布尺寸随时会变；用 ResizeObserver 而不是监听 window.resize，
    // 因为拖分隔条并不会触发 window 的 resize 事件。
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    ro?.observe(el)
    return () => ro?.disconnect()
  }, [ref])
  return size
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
  padding: 3,
  zIndex: 16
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

/** 轻量反馈气泡：靠右下，避开与对齐工具条争位置 */
const hintStyle: React.CSSProperties = {
  position: 'absolute',
  left: '50%',
  bottom: 14,
  transform: 'translateX(-50%)',
  background: 'rgba(15,23,42,0.88)',
  color: '#fff',
  borderRadius: 16,
  padding: '5px 14px',
  fontSize: 12.5,
  zIndex: 22,
  pointerEvents: 'none'
}

const coordStyle: React.CSSProperties = {
  position: 'absolute',
  left: 24,
  bottom: 12,
  background: 'rgba(255,255,255,0.92)',
  border: '1px solid #e3e6ea',
  borderRadius: 5,
  padding: '2px 8px',
  fontSize: 11.5,
  color: '#64748b',
  zIndex: 15,
  pointerEvents: 'none'
}
