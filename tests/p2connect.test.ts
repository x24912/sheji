import { describe, expect, it } from 'vitest'
import { IDLE, reduceGesture, type GestureState } from '../src/renderer/src/components/canvas/gesture'
import { edgeArrowOf, edgeDashedOf, edgeRouteFor, portAnchor } from '../src/renderer/src/utils/geom'
import {
  hitEndpoint,
  hitWaypoint,
  insertWaypointOnRoute,
  moveWaypoint,
  nearestPort,
  removeWaypoint,
  resolveDropTarget,
  routeMidpoint
} from '../src/renderer/src/utils/edgeEdit'
import type { Edge, Node } from '../src/renderer/src/types/diagram'

/**
 * P2 单元测试：连线的手绘能力。
 *
 * 画布交互的 bug（折点跳到别处、重连到错的端点、拖完松手又弹回去）绝大多数
 * 出在纯几何与状态迁移上，所以这两部分都在这里钉死 ——
 * 真实窗口的冒烟测试只负责"事件真的接上了没有"。
 */

const node = (id: string, x: number, y: number, w = 100, h = 60): Node => ({
  id,
  type: 'process',
  label: id,
  x,
  y,
  w,
  h
})

const edge = (over: Partial<Edge> = {}): Edge => ({ id: 'e1', from: 'a', to: 'b', ...over })

/** 造一个"按下"事件（画布会按命中结果填 node / connectStart 等字段） */
const down = (over: Record<string, unknown> = {}): Parameters<typeof reduceGesture>[1] =>
  ({
    type: 'pointerDown',
    pointer: { clientX: 0, clientY: 0, button: 0, pointerId: 7 },
    node: null,
    scale: 1,
    tx: 0,
    ty: 0,
    world: { x: 0, y: 0 },
    forcePan: false,
    ...over
  }) as Parameters<typeof reduceGesture>[1]

const move = (x: number, y: number, over: Record<string, unknown> = {}): Parameters<typeof reduceGesture>[1] =>
  ({
    type: 'pointerMove',
    pointer: { clientX: x, clientY: y, button: 0, pointerId: 7 },
    scale: 1,
    world: { x, y },
    ...over
  }) as Parameters<typeof reduceGesture>[1]

const up = (): Parameters<typeof reduceGesture>[1] =>
  ({ type: 'pointerUp', pointer: { clientX: 0, clientY: 0, button: 0, pointerId: 7 } }) as Parameters<typeof reduceGesture>[1]

describe('P2 箭头 / 线型的缺省规则（兼容旧项目文件）', () => {
  it('没写 arrow 的实线边保持"无箭头"（v0.8 观感不变）', () => {
    expect(edgeArrowOf(edge())).toBe('none')
  })

  it('没写 arrow 的虚线边仍然带箭头（include/extend 与手工虚线）', () => {
    expect(edgeArrowOf(edge({ dashed: true }))).toBe('end')
    expect(edgeArrowOf(edge({ branch: 'include' }))).toBe('end')
    expect(edgeArrowOf(edge({ lineStyle: 'dashed' }))).toBe('end')
  })

  it('显式 arrow 优先于一切推导', () => {
    expect(edgeArrowOf(edge({ arrow: 'both', dashed: true }))).toBe('both')
    expect(edgeArrowOf(edge({ arrow: 'none', dashed: true }))).toBe('none')
  })

  it('lineStyle 覆盖旧的 dashed 字段', () => {
    expect(edgeDashedOf(edge({ dashed: true, lineStyle: 'solid' }))).toBe(false)
    expect(edgeDashedOf(edge({ lineStyle: 'dashed' }))).toBe(true)
    expect(edgeDashedOf(edge({ branch: 'extend' }))).toBe(true)
  })
})

describe('P2 端口：锚点与命中', () => {
  const a = node('a', 100, 100, 120, 60)

  it('四个端口的锚点落在对应边中点', () => {
    expect(portAnchor(a, 'top')).toEqual({ x: 160, y: 100 })
    expect(portAnchor(a, 'right')).toEqual({ x: 220, y: 130 })
    expect(portAnchor(a, 'bottom')).toEqual({ x: 160, y: 160 })
    expect(portAnchor(a, 'left')).toEqual({ x: 100, y: 130 })
  })

  it('nearestPort 只在半径内命中，且取最近的那个', () => {
    expect(nearestPort(a, { x: 218, y: 132 }, 11)).toBe('right')
    expect(nearestPort(a, { x: 160, y: 104 }, 11)).toBe('top')
    // 节点正中不是任何端口
    expect(nearestPort(a, { x: 160, y: 130 }, 11)).toBeNull()
  })

  it('resolveDropTarget 端口优先，其次才是节点矩形（落在节点上给 auto）', () => {
    const others = [node('b', 300, 300, 100, 60)]
    expect(resolveDropTarget(others, { x: 300, y: 330 }, 11)).toEqual({ nodeId: 'b', port: 'left' })
    // 节点内部、离端口远 → auto（"拖到图形上就接上"的手感）
    expect(resolveDropTarget(others, { x: 350, y: 330 }, 11)).toEqual({ nodeId: 'b', port: 'auto' })
    // 空白处
    expect(resolveDropTarget(others, { x: 800, y: 800 }, 11)).toBeNull()
  })
})

describe('P2 折点编辑的纯几何', () => {
  const route = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 200, y: 100 }
  ]

  it('双击连线插入折点时，原有中间点一并固化（走线不跳变）', () => {
    const wps = insertWaypointOnRoute(route, { x: 100, y: 0 })
    // 原有的两个拐点 + 新点，顺序按所在段排列
    expect(wps).toHaveLength(3)
    expect(wps).toContainEqual({ x: 100, y: 0 })
    expect(wps).toContainEqual({ x: 100, y: 100 })
    // 插在第二段上 → 新点排在第 2 个中间点位置上
    expect(wps[1]).toEqual({ x: 100, y: 0 })

    const byMiddle = insertWaypointOnRoute(route, { x: 100, y: 50 })
    expect(byMiddle).toHaveLength(3)
    expect(byMiddle[1]).toEqual({ x: 100, y: 50 })
    expect(byMiddle[2]).toEqual({ x: 100, y: 100 })
  })

  it('折点的命中 / 移动 / 删除', () => {
    const wps = [
      { x: 10, y: 10 },
      { x: 50, y: 50 }
    ]
    expect(hitWaypoint(wps, { x: 12, y: 11 }, 6)).toBe(0)
    expect(hitWaypoint(wps, { x: 12, y: 11 }, 1)).toBe(-1)
    // 两个手柄都不在半径内时返回 -1，而不是硬塞一个
    expect(hitWaypoint(wps, { x: 100, y: 100 }, 6)).toBe(-1)

    const moved = moveWaypoint(wps, 1, { x: 80, y: 80 })
    expect(moved[1]).toEqual({ x: 80, y: 80 })
    expect(wps[1]).toEqual({ x: 50, y: 50 }) // 原数组不被改
    expect(removeWaypoint(wps, 0)).toEqual([{ x: 50, y: 50 }])
  })

  it('端点命中取更近的那一头', () => {
    expect(hitEndpoint(route, { x: 2, y: 2 }, 8)).toBe('from')
    expect(hitEndpoint(route, { x: 198, y: 98 }, 8)).toBe('to')
    expect(hitEndpoint(route, { x: 100, y: 50 }, 8)).toBeNull()
  })

  it('routeMidpoint 落在折线中点（不是首尾直线中点）', () => {
    const L = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 }
    ]
    // 总长 200，中点在第二段的 (100, 0) 上
    expect(routeMidpoint(L)).toEqual({ x: 100, y: 0 })
  })
})

describe('P2 路由：端口与单个折点都真的生效', () => {
  const a = node('a', 0, 0, 100, 60)
  const b = node('b', 300, 0, 100, 60)

  it('ports 指定后端点钉在该侧中点，而不是朝对面的边界交点', () => {
    const pts = edgeRouteFor(edge({ ports: { from: 'right', to: 'left' } }), a, b, [])
    expect(pts[0]).toEqual({ x: 100, y: 30 })
    expect(pts[pts.length - 1]).toEqual({ x: 300, y: 30 })
  })

  it('只给一个折点也生效（P2 把门槛从 2 降到 1）', () => {
    const pts = edgeRouteFor(edge({ waypoints: [{ x: 200, y: -80 }] }), a, b, [])
    expect(pts).toContainEqual({ x: 200, y: -80 })
    expect(pts.length).toBeGreaterThanOrEqual(3)
  })

  it('坏折点被过滤掉，连线不会变成非法 path', () => {
    const pts = edgeRouteFor(edge({ waypoints: [{ x: NaN, y: 10 }] }), a, b, [])
    expect(pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
  })
})

describe('P2 状态机：从连接点拖出一条新连线', () => {
  const start = { fromId: 'a', fromPort: 'right' as const, fromAnchor: { x: 100, y: 30 } }

  it('按下进入 connecting 并立刻给出预览线（否则用户觉得按下去没反应）', () => {
    const r = reduceGesture(IDLE, down({ connectStart: start }))
    expect(r.state.phase).toBe('connecting')
    expect(r.state.connect?.fromPort).toBe('right')
    expect(r.effects.connectPreview).toEqual({ from: { x: 100, y: 30 }, to: { x: 0, y: 0 }, target: null })
  })

  it('移动时预览跟着指针走，并带上落点用于高亮', () => {
    const s1 = reduceGesture(IDLE, down({ connectStart: start })).state
    const r = reduceGesture(s1, move(300, 200, { dropTarget: { nodeId: 'b', port: 'left' } }))
    expect(r.state.phase).toBe('connecting')
    expect(r.effects.connectPreview).toEqual({
      from: { x: 100, y: 30 },
      to: { x: 300, y: 200 },
      target: { nodeId: 'b', port: 'left' }
    })
  })

  it('落在目标节点上松手 → connectDrop，两端端口原样带过去', () => {
    let s = reduceGesture(IDLE, down({ connectStart: start })).state
    s = reduceGesture(s, move(300, 200, { dropTarget: { nodeId: 'b', port: 'left' } })).state
    const r = reduceGesture(s, up())
    expect(r.state.phase).toBe('idle')
    expect(r.effects.connectDrop).toEqual({ fromId: 'a', fromPort: 'right', toId: 'b', toPort: 'left' })
    expect(r.effects.connectPreview).toBeNull()
  })

  it('落在空白处松手 → 不产生悬空连线', () => {
    let s = reduceGesture(IDLE, down({ connectStart: start })).state
    s = reduceGesture(s, move(500, 500, { dropTarget: null })).state
    const r = reduceGesture(s, up())
    expect(r.effects.connectDrop).toBeUndefined()
    expect(r.state.phase).toBe('idle')
  })

  it('落回自己身上松手 → 不连线（自环在流程图里没有意义）', () => {
    let s = reduceGesture(IDLE, down({ connectStart: start })).state
    s = reduceGesture(s, move(120, 40, { dropTarget: { nodeId: 'a', port: 'top' } })).state
    const r = reduceGesture(s, up())
    expect(r.effects.connectDrop).toBeUndefined()
  })

  it('失焦必须收尾并清掉预览（否则会留下一条跟着鼠标的幽灵线）', () => {
    const s1 = reduceGesture(IDLE, down({ connectStart: start })).state
    const r = reduceGesture(s1, { type: 'blur' })
    expect(r.state.phase).toBe('idle')
    expect(r.effects.connectPreview).toBeNull()
  })
})

describe('P2 状态机：拖折点', () => {
  const base = [
    { x: 100, y: 0 },
    { x: 100, y: 100 }
  ]
  const drag = (over: Record<string, unknown> = {}): Parameters<typeof reduceGesture>[1] =>
    down({ waypointDrag: { edgeId: 'e1', index: 1, waypoints: base, current: { x: 100, y: 100 } }, ...over })

  it('按下进入 draggingWaypoint', () => {
    const r = reduceGesture(IDLE, drag())
    expect(r.state.phase).toBe('draggingWaypoint')
    expect(r.state.edit?.waypointIndex).toBe(1)
  })

  it('移动只改被抓住的那个折点，并以按下快照为基准（不逐帧累加）', () => {
    let s = reduceGesture(IDLE, drag()).state
    const r1 = reduceGesture(s, move(150, 120))
    expect(r1.effects.waypointChange?.waypoints).toEqual([
      { x: 100, y: 0 },
      { x: 150, y: 120 }
    ])
    s = r1.state
    const r2 = reduceGesture(s, move(160, 130))
    // 关键：第二次移动是以"按下快照 + 当前指针"算的，不是在上一次结果上再加
    expect(r2.effects.waypointChange?.waypoints).toEqual([
      { x: 100, y: 0 },
      { x: 160, y: 130 }
    ])
  })

  it('历史只提交一次（第一次移动），否则一次拖拽会塞满撤销栈', () => {
    let s = reduceGesture(IDLE, drag()).state
    const r1 = reduceGesture(s, move(150, 120))
    expect(r1.effects.commitHistory).toBe(true)
    s = r1.state
    const r2 = reduceGesture(s, move(160, 130))
    expect(r2.effects.commitHistory).toBeFalsy()
  })

  it('松手回到 idle，折点结果保留在 store 侧（状态机不再下发）', () => {
    let s = reduceGesture(IDLE, drag()).state
    s = reduceGesture(s, move(150, 120)).state
    const r = reduceGesture(s, up())
    expect(r.state.phase).toBe('idle')
    expect(r.effects.waypointChange).toBeUndefined()
  })
})

describe('P2 状态机：端点重连', () => {
  const start = { edgeId: 'e1', end: 'to' as const, otherAnchor: { x: 0, y: 0 }, current: { x: 100, y: 0 } }

  it('按下进入 draggingEndpoint，移动给出预览', () => {
    const s1 = reduceGesture(IDLE, down({ endpointDrag: start })).state
    expect(s1.phase).toBe('draggingEndpoint')
    const r = reduceGesture(s1, move(300, 50, { dropTarget: { nodeId: 'c', port: 'auto' } }))
    expect(r.effects.endpointPreview).toEqual({ edgeId: 'e1', end: 'to', to: { x: 300, y: 50 } })
  })

  it('落在别的节点上松手 → reconnect', () => {
    let s = reduceGesture(IDLE, down({ endpointDrag: start })).state
    s = reduceGesture(s, move(300, 50, { dropTarget: { nodeId: 'c', port: 'top' } })).state
    const r = reduceGesture(s, up())
    expect(r.effects.reconnect).toEqual({ edgeId: 'e1', end: 'to', nodeId: 'c', port: 'top' })
    expect(r.effects.endpointPreview).toBeNull()
  })

  it('松在空白处 → 不改动这条连线（保持原样而不是断开）', () => {
    let s = reduceGesture(IDLE, down({ endpointDrag: start })).state
    s = reduceGesture(s, move(999, 999, { dropTarget: null })).state
    const r = reduceGesture(s, up())
    expect(r.effects.reconnect).toBeUndefined()
    expect(r.state.phase).toBe('idle')
  })
})

describe('P2 状态机：新状态不与既有手势互相干扰', () => {
  it('已有手势进行中时，新的按下事件被忽略（多指串扰不留残留）', () => {
    const s1: GestureState = reduceGesture(IDLE, down({ connectStart: { fromId: 'a', fromPort: 'top', fromAnchor: { x: 0, y: 0 } } })).state
    const r = reduceGesture(s1, down({ connectStart: { fromId: 'b', fromPort: 'left', fromAnchor: { x: 9, y: 9 } } }))
    expect(r.state.connect?.fromId).toBe('a')
  })

  it('右键仍然只开菜单，不会误入连线状态', () => {
    const r = reduceGesture(
      IDLE,
      down({ pointer: { clientX: 5, clientY: 6, button: 2, pointerId: 7 }, connectStart: { fromId: 'a', fromPort: 'top', fromAnchor: { x: 0, y: 0 } } })
    )
    expect(r.state.phase).toBe('idle')
    expect(r.effects.contextMenu).toEqual({ x: 5, y: 6 })
  })
})
