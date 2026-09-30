import type { Pt } from '../../utils/geom'
import { bboxOf, clipGuides, snapBox, type Box, type Guide } from '../../utils/align'

/**
 * 画布交互状态机（P0 地基 → P1 扩展）。
 *
 * 改造前，手势状态散落在一堆 useRef 里，靠"哪个字段非空"隐式判断当前处于什么状态：
 *   dragState / panState / panCandidate / pendingRef / connecting / spaceRef …
 * 问题很明显：
 *  · 状态含义只能从代码推断，加一种手势要在多处插判断，容易漏（native drag 那个
 *    bug 就属于"手势被浏览器抢走"而状态机里没有这一路）；
 *  · 非法迁移无人拦截（比如"正在拖节点"时又进入"待平移"）；
 *  · 出问题很难排查——不知道当时到底处于哪个状态。
 *
 * 这里把状态与迁移收敛成显式定义：状态是有限枚举，迁移是纯函数，
 * Canvas 只负责"发生什么事件 → 派发什么事件"。好处是新增手势时只需在迁移表里
 * 加一条，不会把已有手势碰坏 —— P1 的"框选"与"多选整组拖动"就是按这个方式加的。
 *
 * P1 新增三件事：
 *  1. **多选拖动**：按下时把"整组选中成员"连同各自起始坐标一起快照进状态，
 *     移动时对整组施加同一个增量。增量从**按下那一刻**算起而不是逐帧累加，
 *     所以每个节点最终位置精确等于"按下位置 + 总增量"，不会累积漂移。
 *  2. **框选（marquee）**：空白左键按下先进入 pendingMarquee，越过阈值才成了
 *     marquee；点一下就松手仍然只是"取消选择"，与旧手感一致。
 *     确实想平移的用户按住空格/中键，或打开「空白拖动=平移」兼容开关。
 *  3. **吸附**：参考线（与其他节点的边/中线对齐）与网格吸附都在这里算。
 *     把整组的**联合包围盒**当刚体去吸附，而不是每个节点各吸各的 ——
 *     后者会把用户摆好的相对位置打乱。
 */

/**
 * 画布当前处于哪种手势。`pending*` 一律表示"已按下但还没越过阈值"，
 * 越过阈值后进入同名进行态。
 */
export type GesturePhase =
  | 'idle' // 空闲：没有手势进行中
  | 'pendingDrag' // 已按在节点上，还没超过拖动阈值（用于区分"单击选中"与"拖动"）
  | 'dragging' // 正在拖动节点（单个或整组）
  | 'pendingPan' // 已按在空白处，还没超过阈值（用于区分"点空白取消选择"与"拖动画布"）
  | 'panning' // 正在平移画布
  | 'pendingMarquee' // 已按在空白处，还没超过阈值（可能变成框选）
  | 'marquee' // 正在拖出选择框

/** 触发手势的指针信息 */
export interface PointerInfo {
  clientX: number
  clientY: number
  button: number
  pointerId: number
}

/** 被拖动的一个成员：节点 id + 按下瞬间的世界坐标 */
export interface DragMember {
  id: string
  startX: number
  startY: number
}

export interface DragPayload {
  /** 主节点（按下时命中的那个）；单选拖动时它就是唯一成员 */
  id: string
  /**
   * 本次拖动要一起移动的全部节点（多选/整组时不止一个）。
   *
   * 之所以在按下瞬间快照坐标，而不是每帧去 store 读：拖动中 store 里的坐标
   * 已经被本帧写过了，再拿它当基准会把已施加的增量重复算一次，节点越拖越快。
   */
  members: DragMember[]
  /**
   * 按下瞬间的指针【屏幕】坐标。
   *
   * 位移全程在屏幕空间里算：`屏幕增量 ÷ 当前 scale = 世界增量`。
   * 之所以不直接记世界坐标，是因为世界坐标依赖"换算用的矩形/视口参数"，
   * 而手势进行中这些值可能变化（另一个节点正开着就地编辑器、失焦保存触发重渲染），
   * 一旦基准变了位移就会被放大 —— 实测拖 81px 结果移动了 274px。
   * 屏幕坐标是浏览器给的原始值，不受任何内部状态影响，作为基准最可靠。
   */
  startClientX: number
  startClientY: number
  /** 是否已经越过阈值并提交过历史 */
  committed: boolean
  /** 是否处于"复制拖动"（按住 Alt）：松手时把副本落库 */
  copying: boolean
  /** 拖动中要显示的参考线（由吸附算出） */
  guides: Guide[]
  /**
   * 最近一次算出的增量。存进状态而不是放在模块级变量里，是为了让
   * "松手时把副本放哪里"能由纯函数决定 —— 否则同一张图连拖两次，
   * 第二次的副本会落到第一次的增量上。
   */
  lastDx: number
  lastDy: number
}

export interface PanPayload {
  startClientX: number
  startClientY: number
  startTx: number
  startTy: number
}

export interface MarqueePayload {
  /** 按下瞬间的【世界】坐标（框选锚点） */
  startWorld: Pt
  /** 当前指针的【世界】坐标 */
  currentWorld: Pt
  /** 按下时是否按着 Shift/Ctrl（加选：与原有选择集取并集） */
  additive: boolean
  /** 按下时已有的选择集（additive 时要用它做并集） */
  base: string[]
}

export interface GestureState {
  phase: GesturePhase
  /** 当前手势对应的指针 id；用于忽略其它指针的串扰 */
  pointerId: number | null
  drag: DragPayload | null
  pan: PanPayload | null
  marquee: MarqueePayload | null
}

export const IDLE: GestureState = { phase: 'idle', pointerId: null, drag: null, pan: null, marquee: null }

/** 超过这个屏幕像素才算"拖动"，低于则视为单击 */
export const DRAG_THRESHOLD_PX = 0.5
/** 空白处超过这个像素才算"平移画布" */
export const PAN_THRESHOLD_PX = 4
/** 空白处超过这个像素才算"框选"（比平移阈值灵敏，框选是高频操作） */
export const MARQUEE_THRESHOLD_PX = 3

/**
 * 吸附阈值（屏幕像素）。用屏幕像素而不是世界像素：放大画布后
 * "手感上的吸附距离"应当保持不变，否则放大后参考线会变得非常黏手。
 */
export const SNAP_SCREEN_PX = 6

/** 吸附时要参考的静止节点盒子 */
export interface SnapCandidate extends Box {
  id: string
}

export type GestureEvent =
  | {
      type: 'pointerDown'
      pointer: PointerInfo
      /** 命中的节点（null 表示按在空白处） */
      node: { id: string; x: number; y: number } | null
      /** 当前视口缩放：屏幕位移换算成世界位移时用 */
      scale: number
      /** 当前视口平移量（空白按压时需要记下来做旧版平移兜底） */
      tx: number
      ty: number
      /** 按下瞬间指针的【世界】坐标（框选锚点） */
      world?: Pt
      /** 是否处于"空格/中键平移"模式 */
      forcePan: boolean
      /** 按下瞬间就被选中的全部成员（多选/整组）；缺省时以 node 为唯一成员 */
      dragMembers?: DragMember[]
      /** 按下瞬间的选择集（框选要用它做并集） */
      selectedBefore?: string[]
      /** 该图是否禁止拖拽（固定布局）：只允许选中，不允许移动节点 */
      dragDisabled?: boolean
      /** 按住 Alt：复制拖动 */
      altKey?: boolean
      /** 按住 Shift/Ctrl：加选语义 */
      additive?: boolean
      /** 空白拖动是否解释为"平移"（旧版兼容）；缺省 false = 框选 */
      blankDragPan?: boolean
    }
  | {
      type: 'pointerMove'
      pointer: PointerInfo
      scale: number
      /** 当前指针的【世界】坐标（框选用） */
      world: Pt
      /** 所有可参与吸附的静止节点盒子（调用方已排除正在拖动的成员与隐藏节点） */
      snapCandidates?: SnapCandidate[]
      snapToGrid?: boolean
      gridSize?: number
      smartGuides?: boolean
    }
  | { type: 'pointerUp'; pointer: PointerInfo }
  | { type: 'pointerCancel' }
  /** 窗口失焦 / 指针被系统抢走：必须回到 idle，否则会"卡在拖动中"再也点不动 */
  | { type: 'blur' }
  /** 进入连线模式会取消当前手势 */
  | { type: 'cancel' }

/** 迁移产生的副作用，由 Canvas 执行（状态机本身不碰 DOM / store） */
export interface GestureEffects {
  /** 需要选中某个节点 */
  select?: string[]
  /** 需要清空选择（点击空白） */
  clearSelection?: boolean
  /** 节点被拖到新位置（单选快捷方式） */
  moveNode?: { id: string; x: number; y: number }
  /** 整组被拖到新位置。单选时也会走这里，保持一条代码路径 */
  moveMany?: Array<{ id: string; x: number; y: number }>
  /** 视口平移 */
  panTo?: { tx: number; ty: number }
  /** 首次真正移动：写一条撤销历史 */
  commitHistory?: boolean
  /** 框选矩形（世界坐标，x/y 为左上角）；null 表示框选结束、该清掉选择框 */
  marqueeBox?: Box | null
  /** 吸附参考线（世界坐标，已裁剪到相关节点附近）；空数组表示清掉 */
  guides?: Guide[]
  /** 松手时要落库的"复制拖动"副本（世界增量已算好） */
  dropCopies?: Array<{ id: string; startX: number; startY: number; dx: number; dy: number }>
  /** 右键菜单：在空白处按下右键 */
  contextMenu?: { x: number; y: number }
}

export interface GestureResult {
  state: GestureState
  effects: GestureEffects
}

/** 把两个世界坐标标准化成一个 Box（支持任意拖动方向） */
export function marqueeBoxOf(a: Pt, b: Pt): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y)
  }
}

/**
 * 对"整组移动"求吸附后的增量。
 *
 * 把整组的联合包围盒当刚体去吸附（整体一起贴参考线），而不是每个节点各自吸附 ——
 * 后者会把用户摆好的相对位置打乱，那是拖动时最不希望发生的事。
 *
 * 参考线优先于网格：参考线表达"与其他图形对齐"，语义更强；两者同时命中时
 * 听参考线的，否则网格会把刚对上的位置又拉走。
 */
export function snapMembers(
  members: DragMember[],
  dx: number,
  dy: number,
  candidates: SnapCandidate[],
  scale: number,
  gridSize: number,
  snapToGrid: boolean,
  smartGuides: boolean
): { dx: number; dy: number; guides: Guide[] } {
  const byId = new Map(candidates.map((c) => [c.id, c]))
  const selfBoxes: Box[] = members.map((m) => {
    const src = byId.get(m.id)
    return { x: m.startX + dx, y: m.startY + dy, w: src?.w ?? 0, h: src?.h ?? 0 }
  })
  // 拖动成员自己不能出现在吸附参考里，否则会"吸附到自己"而抖成一团
  const selfIds = new Set(members.map((m) => m.id))
  const others: Box[] = candidates.filter((c) => !selfIds.has(c.id)).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }))
  const union = bboxOf(selfBoxes)
  const threshold = SNAP_SCREEN_PX / (scale > 0 ? scale : 1)

  let outDx = dx
  let outDy = dy
  let guides: Guide[] = []

  if (smartGuides && others.length > 0) {
    const snapped = snapBox({ moving: union, others, threshold })
    if (snapped.guides.length > 0) {
      outDx = dx + (snapped.x - union.x)
      outDy = dy + (snapped.y - union.y)
      guides = clipGuides(
        snapped.guides,
        { x: union.x + (outDx - dx), y: union.y + (outDy - dy), w: union.w, h: union.h },
        others
      )
    }
  }
  if (guides.length === 0 && snapToGrid && gridSize > 0) {
    // 把整组联合包围盒的**左/上边缘**吸到最近的网格线，再换算回增量 ——
    // 整组始终作为刚体移动，内部相对位置一个像素都不变。
    // 注意不是把每个节点各吸一次：那会把摆好的排布打散。
    outDx = dx + (Math.round((union.x + dx) / gridSize) * gridSize - (union.x + dx))
    outDy = dy + (Math.round((union.y + dy) / gridSize) * gridSize - (union.y + dy))
  }
  return { dx: outDx, dy: outDy, guides }
}

/**
 * 状态迁移（纯函数）。
 *
 * 非法事件一律返回原状态、无副作用 —— 这样"拖动中又收到 pointerDown"
 * 这类串扰不会把状态搞乱。
 */
export function reduceGesture(state: GestureState, event: GestureEvent): GestureResult {
  const result = reduceInner(state, event)
  // 手势 trace：排查"拖不动"这类问题时要能看到每次事件把状态带到了哪里。
  // 只保留最近 80 条，且仅在全局 trace 缓冲区存在时才记录，零开销。
  const dbg = (globalThis as { __dsGestureTrace?: unknown[] }).__dsGestureTrace
  if (dbg) {
    const eff = result.effects
    dbg.push(
      `${event.type} ${state.phase}->${result.state.phase}` +
        (eff.moveNode ? ` move(${Math.round(eff.moveNode.x)},${Math.round(eff.moveNode.y)})` : '') +
        (eff.moveMany ? ` moveMany(${eff.moveMany.length})` : '') +
        (eff.marqueeBox ? ` marquee(${Math.round(eff.marqueeBox.w)}x${Math.round(eff.marqueeBox.h)})` : '') +
        (eff.clearSelection ? ' clearSel' : '') +
        (eff.commitHistory ? ' commit' : '')
    )
    if (dbg.length > 80) dbg.shift()
  }
  return result
}

const idle = (effects: GestureEffects = {}): GestureResult => ({ state: IDLE, effects })

function reduceInner(state: GestureState, event: GestureEvent): GestureResult {
  switch (event.type) {
    case 'pointerDown': {
      // 已有手势在进行时忽略新的 pointerDown（多指/串扰）
      if (state.phase !== 'idle') return { state, effects: {} }
      const { pointer, node, tx, ty, forcePan } = event

      // 右键不进拖动：交给 Canvas 开右键菜单。返回 idle 是为了不让状态卡住。
      if (pointer.button === 2) {
        return idle({ contextMenu: { x: pointer.clientX, y: pointer.clientY } })
      }

      // 空格/中键：无论按在哪里都进入平移
      if (forcePan) {
        return {
          state: {
            phase: 'panning',
            pointerId: pointer.pointerId,
            drag: null,
            pan: {
              startClientX: pointer.clientX,
              startClientY: pointer.clientY,
              startTx: tx,
              startTy: ty
            },
            marquee: null
          },
          effects: {}
        }
      }

      const panPayload = (): PanPayload => ({
        startClientX: pointer.clientX,
        startClientY: pointer.clientY,
        startTx: tx,
        startTy: ty
      })

      if (node) {
        // 固定布局 / 锁定：只允许选中，不进入拖动
        if (event.dragDisabled) return idle({ select: [node.id] })

        const members: DragMember[] =
          event.dragMembers && event.dragMembers.length > 0
            ? event.dragMembers
            : [{ id: node.id, startX: node.x, startY: node.y }]

        const additive = event.additive === true
        /**
         * 按下位置的**那一刻**就已经在这个选区里了吗？
         *
         * 关键是必须区分"选区里有它"和"只有它"：只有多选（或整组）时才需要保留选区，
         * 单选状态下再按同一个节点不该产生一条毫无意义的 select 副作用。
         */
        const before = event.selectedBefore ?? []
        /**
         * 需要改选区吗？
         *
         *  · 没选中的节点 → 改成只选它（点哪儿选哪儿，旧手感）；
         *  · 已选中的多选成员 → 一条副作用都不发，整组拖动全靠保留原选区；
         *  · 已选中、且选区里只有它 → 也发一次：这是幂等的（store 里本来就是它），
         *    不会产生任何可见变化，但省掉了"单选拖动要不要发 select"这种边界特判。
         */
        const effects: GestureEffects = {}
        if (!additive && (!before.includes(node.id) || before.length === 1)) effects.select = [node.id]

        return {
          state: {
            phase: 'pendingDrag',
            pointerId: pointer.pointerId,
            drag: {
              id: node.id,
              members,
              startClientX: pointer.clientX,
              startClientY: pointer.clientY,
              committed: false,
              copying: event.altKey === true,
              guides: [],
              lastDx: 0,
              lastDy: 0
            },
            pan: null,
            marquee: null
          },
          effects
        }
      }

      // 空白处：【P1】缺省是框选；打开兼容开关（或按着空格/中键）才是平移
      if (event.blankDragPan === true) {
        return {
          state: { phase: 'pendingPan', pointerId: pointer.pointerId, drag: null, pan: panPayload(), marquee: null },
          effects: {}
        }
      }
      const anchor = event.world ?? { x: 0, y: 0 }
      return {
        state: {
          phase: 'pendingMarquee',
          pointerId: pointer.pointerId,
          drag: null,
          pan: panPayload(),
          marquee: {
            startWorld: anchor,
            currentWorld: anchor,
            additive: event.additive === true,
            base: event.selectedBefore ?? []
          }
        },
        effects: {}
      }
    }

    case 'pointerMove': {
      const { pointer, scale, world } = event
      if (state.pointerId !== null && pointer.pointerId !== state.pointerId) return { state, effects: {} }
      // scale 兜底，避免除零
      const k = scale > 0 ? scale : 1

      if (state.phase === 'pendingDrag' && state.drag) {
        const dScreen = Math.hypot(
          pointer.clientX - state.drag.startClientX,
          pointer.clientY - state.drag.startClientY
        )
        if (dScreen < DRAG_THRESHOLD_PX) return { state, effects: {} }
        // 越过阈值：这一刻才写历史，单纯点击不污染撤销栈
        return dragMove({ ...state.drag, committed: true }, pointer, k, event, true)
      }

      if (state.phase === 'dragging' && state.drag) {
        return dragMove(state.drag, pointer, k, event, false)
      }

      if (state.phase === 'pendingPan' && state.pan) {
        const dx = pointer.clientX - state.pan.startClientX
        const dy = pointer.clientY - state.pan.startClientY
        if (Math.hypot(dx, dy) <= PAN_THRESHOLD_PX) return { state, effects: {} }
        return {
          state: { ...state, phase: 'panning' },
          effects: { panTo: { tx: state.pan.startTx + dx, ty: state.pan.startTy + dy } }
        }
      }

      if (state.phase === 'panning' && state.pan) {
        return {
          state,
          effects: {
            panTo: {
              tx: state.pan.startTx + (pointer.clientX - state.pan.startClientX),
              ty: state.pan.startTy + (pointer.clientY - state.pan.startClientY)
            }
          }
        }
      }

      if ((state.phase === 'pendingMarquee' || state.phase === 'marquee') && state.marquee) {
        // 阈值只用于"pending → marquee"这一步；已经进入 marquee 后不必再判
        if (state.phase === 'pendingMarquee' && state.pan) {
          const dScreen = Math.hypot(
            pointer.clientX - state.pan.startClientX,
            pointer.clientY - state.pan.startClientY
          )
          if (dScreen < MARQUEE_THRESHOLD_PX) return { state, effects: {} }
        }
        const next = { ...state.marquee, currentWorld: world }
        return {
          state: { ...state, phase: 'marquee', marquee: next },
          effects: { marqueeBox: marqueeBoxOf(next.startWorld, next.currentWorld) }
        }
      }
      return { state, effects: {} }
    }

    case 'pointerUp': {
      if (state.pointerId !== null && event.pointer.pointerId !== state.pointerId) return { state, effects: {} }
      const effects: GestureEffects = {}

      // 按下空白但没有拖动 → 视为"点击空白"，取消选择
      if (state.phase === 'pendingPan') effects.clearSelection = true

      if (state.phase === 'dragging' && state.drag) {
        effects.guides = []
        // 复制拖动：把副本放到"按下位置 + 总增量"处，由 Canvas 真正创建
        if (state.drag.copying && (state.drag.lastDx !== 0 || state.drag.lastDy !== 0)) {
          effects.dropCopies = state.drag.members.map((m) => ({
            id: m.id,
            startX: m.startX,
            startY: m.startY,
            dx: state.drag!.lastDx,
            dy: state.drag!.lastDy
          }))
        }
      }

      // 框选结束：清掉选择框。真正"哪些被框住"由 Canvas 按最终矩形算
      if (state.phase === 'marquee') effects.marqueeBox = null
      // 点了空白但没有拖出框 → 取消选择
      if (state.phase === 'pendingMarquee') effects.clearSelection = true

      return { state: IDLE, effects }
    }

    case 'pointerCancel':
    case 'blur':
    case 'cancel':
      // 回滚到空闲。不在这里撤销位移：拖动过程中的中间态已经写进 store，
      // 由用户 Ctrl+Z 处理，此前置的 commitHistory 保证了这一步可撤销。
      return idle()
    default:
      return { state, effects: {} }
  }
}

/** 计算一次拖动移动：成员位移 + 吸附参考线 */
function dragMove(
  drag: DragPayload,
  pointer: PointerInfo,
  scale: number,
  event: Extract<GestureEvent, { type: 'pointerMove' }>,
  firstMove: boolean
): GestureResult {
  const snapped = snapMembers(
    drag.members,
    (pointer.clientX - drag.startClientX) / scale,
    (pointer.clientY - drag.startClientY) / scale,
    event.snapCandidates ?? [],
    scale,
    event.gridSize ?? 24,
    event.snapToGrid === true,
    event.smartGuides === true
  )
  const nextDrag: DragPayload = { ...drag, committed: true, guides: snapped.guides, lastDx: snapped.dx, lastDy: snapped.dy }
  const moves = drag.members.map((m) => ({
    id: m.id,
    x: m.startX + snapped.dx,
    y: m.startY + snapped.dy
  }))
  return {
    state: { phase: 'dragging', pointerId: pointer.pointerId, drag: nextDrag, pan: null, marquee: null },
    effects: {
      commitHistory: firstMove,
      moveMany: moves,
      // 单选时也给一个 moveNode：旧调用点与既有测试不必改
      moveNode: moves.length === 1 ? moves[0] : undefined,
      guides: snapped.guides
    }
  }
}

/** 当前是否处于"抑制 hover/rAF 调度"的状态（没有手势时不排帧） */
export function isGestureActive(state: GestureState): boolean {
  return state.phase !== 'idle'
}
