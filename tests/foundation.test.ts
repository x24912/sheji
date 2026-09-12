/**
 * @vitest-environment jsdom
 *
 * P0 地基回归测试：sourceKey、图形注册表、项目迁移、自动保存。
 *
 * 这里用 jsdom 是因为「自动保存」依赖 localStorage。
 * 只给这个文件开 DOM 环境（vitest 的 docblock 指令），
 * 其它纯逻辑测试继续跑在 node 下 —— 全局开 jsdom 会让整体测试慢上百倍。
 */
import { describe, expect, it, beforeEach } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateErd } from '../src/renderer/src/generators/erdGenerator'
import { generateStructure } from '../src/renderer/src/generators/structureGenerator'
import { useDiagramStore } from '../src/renderer/src/store/useDiagramStore'
import {
  AUTOSAVE_INTERVAL,
  clearAutoSave,
  formatSavedAt,
  hasContent,
  readAutoSave,
  writeAutoSave
} from '../src/renderer/src/store/autoSave'
import { shapeSpec, diamondPoints, labelLayout, parallelogramPoints, pentagonPoints, stickmanParts, nodeHitBox } from '../src/renderer/src/theme/shapeRegistry'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'
import type { NodeType } from '../src/renderer/src/types/diagram'

/**
 * P0 地基回归测试：sourceKey、图形注册表、项目迁移、自动保存。
 */

const SQL = `
CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='用户表';
CREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='订单表';
`

describe('sourceKey：稳定业务标识', () => {
  it('E-R 总图给实体/属性/联系/边都分配了可预测的 key', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const keys = d.nodes.map((n) => n.sourceKey)
    expect(keys).toContain('table:users')
    expect(keys).toContain('table:orders')
    expect(keys).toContain('field:users.id')
    expect(keys).toContain('relation:users-orders')
    // 每个生成节点都应该有 key（没有 key 就无法做增量合并）
    expect(keys.every((k) => typeof k === 'string' && k.length > 0)).toBe(true)
    // key 不能重复，否则合并时会认错节点
    expect(new Set(keys).size).toBe(keys.length)
    expect(d.edges.every((e) => !!e.sourceKey)).toBe(true)
  })

  it('同样的输入产生同样的 key（跨次生成可对齐）', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const a = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const b = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    // id 是随机的，但 sourceKey 必须一致 —— 增量合并全靠这个
    expect(a.nodes.map((n) => n.sourceKey).sort()).toEqual(b.nodes.map((n) => n.sourceKey).sort())
  })

  it('ERD 与结构图也带 key', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const erd = generateErd({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    expect(erd.nodes.map((n) => n.sourceKey)).toContain('table:users')

    const st = generateStructure({ text: '系统\n    模块A\n        功能1\n    模块B', settings: DEFAULT_SETTINGS })
    expect(st.nodes.every((n) => !!n.sourceKey)).toBe(true)
    expect(st.nodes[0].sourceKey).toBe('tree:1-系统')
    // 子节点 key 带层级路径，插入新节点不会让后面的兄弟全部错位
    expect(st.nodes.some((n) => /^tree:1-系统\/1-模块A/.test(n.sourceKey ?? ''))).toBe(true)
  })
})

describe('shapeRegistry：形状定义唯一事实来源', () => {
  it('每种节点类型都有规格，且关键形状分类正确', () => {
    const kinds: NodeType[] = [
      'entity', 'attribute', 'relation', 'table', 'role', 'usecase', 'system',
      'start', 'end', 'process', 'decision', 'io', 'exception', 'text'
    ]
    const expectKind: Partial<Record<NodeType, string>> = {
      entity: 'rect',
      process: 'rect',
      attribute: 'ellipse',
      usecase: 'ellipse',
      relation: 'diamond',
      decision: 'diamond',
      io: 'parallelogram',
      exception: 'pentagon',
      start: 'stadium',
      end: 'stadium',
      role: 'stickman',
      system: 'boundary',
      table: 'table',
      text: 'none'
    }
    for (const t of kinds) {
      const spec = shapeSpec(t)
      expect(spec, `${t} 缺少形状规格`).toBeTruthy()
      if (expectKind[t]) expect(spec.kind, `${t} 的形状类别`).toBe(expectKind[t])
    }
  })

  it('几何函数返回与旧实现一致的顶点', () => {
    const box = { x: 0, y: 0, w: 100, h: 50 }
    expect(diamondPoints(box)).toEqual([
      { x: 50, y: 0 },
      { x: 100, y: 25 },
      { x: 50, y: 50 },
      { x: 0, y: 25 }
    ])
    // 平行四边形向右倾斜 16（w*0.2 与上限 16 取小）
    expect(parallelogramPoints(box)[0]).toEqual({ x: 16, y: 0 })
    expect(parallelogramPoints(box)[2]).toEqual({ x: 84, y: 50 })
    // 五边形左上角切角 12
    expect(pentagonPoints(box)[0]).toEqual({ x: 12, y: 0 })
    expect(pentagonPoints(box).length).toBe(5)
  })

  it('小人几何各部件比例固定', () => {
    const p = stickmanParts({ x: 0, y: 0, w: 76, h: 84 })
    expect(p.headCx).toBeCloseTo(38)
    // 头半径取宽高较小者：min(76,84)*0.16
    expect(p.headR).toBeCloseTo(Math.min(76, 84) * 0.16)
    // 躯干起点必须在头部下方，否则小人的头和身体会连在一起
    expect(p.bodyTop).toBeGreaterThan(p.headCy + p.headR)
  })

  it('文字排布：各形状的可用宽度符合几何', () => {
    const box = { x: 0, y: 0, w: 100, h: 50 }
    const ellipse = labelLayout('attribute', box, 13)
    const rect = labelLayout('entity', box, 13)
    const diamond = labelLayout('relation', box, 13)
    // 椭圆按内接正方形边长算，菱形收得更紧（中部最宽但上下收窄）
    expect(ellipse.maxWidth).toBeCloseTo(100 * Math.SQRT2 - 12)
    expect(diamond.maxWidth).toBeCloseTo(100 * 0.66)
    expect(rect.maxWidth).toBeCloseTo(84)
    expect(ellipse.anchor).toBe('middle')
    expect(diamond.anchor).toBe('middle')
    // 系统标题贴左上角
    const sys = labelLayout('system', { x: 10, y: 20, w: 200, h: 100 }, 13)
    expect(sys.anchor).toBe('start')
    expect(sys.startX).toBe(22)
    expect(sys.startY).toBe(38)
    // 角色名画在图形下方
    const role = labelLayout('role', box, 13)
    expect(role.cy).toBe(64)
  })

  it('画布与 SVG 导出使用同一套形状规格（防止四处漂移）', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const svg = diagramToSvg(d)
    // 每种出现在图里的形状都应该被渲染成对应的元素
    if (d.nodes.some((n) => n.type === 'entity')) expect(svg).toContain('<rect')
    if (d.nodes.some((n) => n.type === 'attribute')) expect(svg).toContain('<ellipse')
    if (d.nodes.some((n) => n.type === 'relation')) expect(svg).toContain('<polygon')
    // 投影与画布一致
    expect(svg).toContain('ds-node-shadow')
    // 导出物不应可拖拽（浏览器打开时不会出现原生拖拽虚影）
    expect(svg).toContain('draggable="false"')
  })
})

describe('项目迁移：v1 文件仍可打开', () => {
  beforeEach(() => {
    useDiagramStore.getState().resetAll()
  })

  it('缺少 sourceKey 的旧节点被接受，且不影响渲染', () => {
    const legacy = {
      erTotal: {
        id: 'legacy-1',
        kind: 'erTotal',
        title: '旧项目',
        nodes: [
          { id: 'n1', type: 'entity', label: 'users', x: 10, y: 20, w: 100, h: 50 },
          { id: 'n2', type: 'attribute', label: 'id', x: 200, y: 20, w: 80, h: 40 }
        ],
        edges: [{ id: 'e1', from: 'n1', to: 'n2', cardinality: '1' }]
      }
    }
    useDiagramStore.getState().loadProject(legacy as never, 'erTotal')
    const d = useDiagramStore.getState().diagrams.erTotal
    expect(d.nodes).toHaveLength(2)
    expect(d.edges).toHaveLength(1)
    // 缺失其它图类型时补成空图，而不是留 undefined（否则切标签会白屏）
    expect(useDiagramStore.getState().diagrams.erd).toBeTruthy()
    expect(useDiagramStore.getState().diagrams.erd.nodes).toEqual([])
  })

  it('损坏的节点/悬挂连线被丢弃，非法参数回落默认值', () => {
    const broken = {
      erd: {
        id: 'b',
        kind: 'erd',
        title: '坏项目',
        nodes: [
          { id: 'ok', type: 'table', label: 'a', x: 0, y: 0, w: 100, h: 50 },
          { id: 'bad-no-coord', type: 'table', label: 'b' },
          null,
          { id: 'ok', type: 'table', label: 'dup', x: 1, y: 1, w: 10, h: 10 }
        ],
        edges: [
          { id: 'e1', from: 'ok', to: 'ghost' },
          { id: 'e2', from: 'ok', to: 'ok', points: [{ x: 'bad', y: 1 }, { x: 2, y: 3 }] }
        ],
        settings: { fontSize: '15', unknownField: 1 }
      }
    }
    useDiagramStore.getState().loadProject(broken as never, 'erd')
    const d = useDiagramStore.getState().diagrams.erd
    // null、重复 id 被丢弃；缺坐标的节点保留但坐标回落 0（容错而不是丢弃，
    // 这样手工改坏一个字段不会让整个节点消失）
    expect(d.nodes).toHaveLength(2)
    const kept = d.nodes.find((n) => n.id === 'ok')!
    expect(kept.label).toBe('a') // 重复 id 取先出现的那个
    const noCoord = d.nodes.find((n) => n.label === 'b')!
    expect(noCoord.x).toBe(0)
    expect(noCoord.y).toBe(0)
    // 悬挂连线（指向不存在的节点）被丢掉；自环保留
    expect(d.edges).toHaveLength(1)
    expect(d.edges[0].id).toBe('e2')
    // 折点里第一个坐标非法 → 过滤后只剩 1 个点，不足以成线，整体作废回落自动路由
    expect(d.edges[0].points).toBeUndefined()
    // 数字字段被安全转换
    expect(d.settings.fontSize).toBe(15)
  })

  it('sourceKey 在保存/载入往返后保留（增量合并的前提）', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    useDiagramStore.getState().replaceDiagram(d)
    const exported = JSON.parse(JSON.stringify(useDiagramStore.getState().exportAll()))
    useDiagramStore.getState().loadProject(exported, 'erTotal')
    const back = useDiagramStore.getState().diagrams.erTotal
    expect(back.nodes.map((n) => n.sourceKey).sort()).toEqual(d.nodes.map((n) => n.sourceKey).sort())
  })
})

describe('自动保存与崩溃恢复', () => {
  beforeEach(() => {
    clearAutoSave()
  })

  it('写入后可读回，时间戳与激活标签保留', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const diagram = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const ok = writeAutoSave({ erTotal: diagram } as never, 'erTotal')
    expect(ok).toBe(true)
    const snap = readAutoSave()
    expect(snap).not.toBeNull()
    expect(snap!.activeKind).toBe('erTotal')
    expect(snap!.diagrams.erTotal.nodes.length).toBe(diagram.nodes.length)
    expect(hasContent(snap)).toBe(true)
  })

  it('全空快照不应提示恢复', () => {
    writeAutoSave(
      { erTotal: { id: 'x', kind: 'erTotal', title: 't', nodes: [], edges: [], settings: DEFAULT_SETTINGS } } as never,
      'erTotal'
    )
    expect(hasContent(readAutoSave())).toBe(false)
  })

  it('损坏的快照返回 null 而不是抛错', () => {
    localStorage.setItem('ds:autosave:v2', '{ this is not json')
    expect(readAutoSave()).toBeNull()
    localStorage.setItem('ds:autosave:v2', JSON.stringify({ version: 2 }))
    expect(readAutoSave()).toBeNull()
  })

  it('恢复快照会走与打开项目相同的容错路径', () => {
    useDiagramStore.getState().restoreAutoSave(
      {
        erTotal: {
          id: 'r',
          kind: 'erTotal',
          title: '恢复',
          nodes: [{ id: 'n', type: 'entity', label: 'x', x: 0, y: 0, w: 10, h: 10 }],
          edges: [{ id: 'e', from: 'n', to: 'nope' }],
          settings: {}
        }
      } as never,
      'erTotal'
    )
    const st = useDiagramStore.getState()
    expect(st.activeKind).toBe('erTotal')
    expect(st.diagrams.erTotal.nodes).toHaveLength(1)
    expect(st.diagrams.erTotal.edges).toHaveLength(0) // 悬挂边被丢弃
    expect(st.diagrams.erTotal.settings.fontSize).toBe(DEFAULT_SETTINGS.fontSize)
    // 恢复不应产生可撤销的历史（它是"载入"而不是"编辑"）
    expect(st.past).toHaveLength(0)
  })

  it('相对时间格式化', () => {
    expect(formatSavedAt(Date.now())).toBe('刚刚')
    expect(formatSavedAt(Date.now() - 5 * 60_000)).toBe('5 分钟前')
    expect(formatSavedAt(0)).toBe('未知时间')
  })

  it('自动保存是节流而不是防抖：连续编辑也会按时落盘', async () => {
    // 防抖写法下"每次修改都重置计时器"，连续拖拽会让它永远不落盘 ——
    // 而崩溃恰恰发生在编辑过程中，所以这里锁住"窗口一到就写"的行为。
    clearAutoSave()
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const makeDiagram = () =>
      generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })

    for (let i = 0; i < 5; i++) {
      useDiagramStore.getState().replaceDiagram(makeDiagram())
      await new Promise((r) => setTimeout(r, 30))
    }
    // 还没到窗口，不应该已经写盘（证明不是"每次变化都写"）
    expect(readAutoSave()).toBeNull()

    // 等过窗口，应当自动落盘
    await new Promise((r) => setTimeout(r, AUTOSAVE_INTERVAL + 400))
    const snap = readAutoSave()
    expect(snap, '节流窗口到期后应自动落盘').not.toBeNull()
    expect(snap!.diagrams.erTotal.nodes.length).toBeGreaterThan(0)
  })
})

describe('双击语义：落在节点范围内就改那一个，只有真正空白才新建', () => {
  /**
   * 这里测的是 Canvas.nodeAtPoint 的判定规则（几何命中），
   * 它保证"双击标签/属性 = 改那一个"，不会在旁边再叠一个新节点。
   * 之所以要按几何而不是按事件 target 判定：Chromium 合成 dblclick 时，
   * 若两次点击之间 DOM 变化过，target 会回退到 <svg>，按 target 判会把
   * "点着标签"误判成"点空白"，于是又新建一个节点。
   */
  interface Box {
    x: number
    y: number
    w: number
    h: number
  }
  /** 与 Canvas 内一致的判定：命中最后一个包含该点的节点 */
  const hit = (nodes: Box[], x: number, y: number): Box | null => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i]
      if (x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h) return n
    }
    return null
  }

  const boxes: Box[] = [
    { x: 0, y: 0, w: 100, h: 50 },
    { x: 200, y: 0, w: 80, h: 40 }
  ]

  it('椭圆的四角（图形之外、外接框之内）仍算命中该节点', () => {
    expect(hit(boxes, 2, 2)).toBe(boxes[0])
    expect(hit(boxes, 98, 48)).toBe(boxes[0])
  })

  it('真正空白处不命中任何节点', () => {
    expect(hit(boxes, 150, 25)).toBeNull()
    expect(hit(boxes, 0, 200)).toBeNull()
  })

  it('节点重叠时命中上层的那个', () => {
    const stacked: Box[] = [
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 10, y: 10, w: 50, h: 50 }
    ]
    expect(hit(stacked, 30, 30)).toBe(stacked[1])
    expect(hit(stacked, 5, 5)).toBe(stacked[0])
  })

  it('边界点算命中（闭区间，避免边缘点判成空白）', () => {
    expect(hit(boxes, 0, 0)).toBe(boxes[0])
    expect(hit(boxes, 100, 50)).toBe(boxes[0])
  })

  it('角色的名字画在小人下方：可点击范围必须包含那行文字', () => {
    // 回归：只按节点矩形判定时，双击"角色名"会落到矩形外的空白，
    // 于是又新建了一个节点（用户反馈的"在标签上又加了一个节点"）。
    const role = { type: 'role' as const, x: 0, y: 0, w: 76, h: 84, label: '普通用户' }
    const box = nodeHitBox(role, 13)
    // 名字的基线在 y + h + 14 附近，必须被框进去
    expect(box.y + box.h).toBeGreaterThan(84 + 14)
    expect(box.x).toBeLessThanOrEqual(0)
    expect(box.x + box.w).toBeGreaterThanOrEqual(76)
  })

  it('普通矩形的可点击范围就等于它的矩形', () => {
    const entity = { type: 'entity' as const, x: 10, y: 20, w: 100, h: 50, label: 'users' }
    expect(nodeHitBox(entity, 13)).toEqual({ x: 10, y: 20, w: 100, h: 50 })
  })

  it('角色名很宽时，可点击范围跟着变宽', () => {
    const short = nodeHitBox({ type: 'role' as const, x: 0, y: 0, w: 76, h: 84, label: '甲' }, 13)
    const long = nodeHitBox({ type: 'role' as const, x: 0, y: 0, w: 76, h: 84, label: '超级管理员角色名' }, 13)
    expect(long.w).toBeGreaterThan(short.w)
  })
})
