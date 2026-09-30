/**
 * @vitest-environment jsdom
 *
 * P1 store 回归测试：多选编辑、剪贴板、组合、层级、样式、持久化字段。
 *
 * 用 jsdom 是因为 store 模块在导入时会挂上自动保存的订阅（依赖 localStorage）。
 * 这里刻意不关心自动保存本身（那部分在 foundation.test.ts 里测），
 * 只验证这一轮新增的编辑能力。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { PASTE_OFFSET, sortByZ, useDiagramStore } from '../src/renderer/src/store/useDiagramStore'
import { createDiagram, type Diagram, type DiagramKind, type Node } from '../src/renderer/src/types/diagram'

const KINDS: DiagramKind[] = ['erTotal', 'erSingle', 'erd', 'structure', 'usecase', 'flowchart']

function freshDiagrams(): Record<string, Diagram> {
  const out: Record<string, Diagram> = {}
  for (const k of KINDS) out[k] = createDiagram(k, k)
  return out
}

const node = (id: string, x = 0, y = 0, w = 100, h = 50): Node => ({
  id,
  type: 'process',
  label: id,
  x,
  y,
  w,
  h
})

const s = (): ReturnType<typeof useDiagramStore.getState> => useDiagramStore.getState()

beforeEach(() => {
  s().loadProject(freshDiagrams(), 'erTotal')
  // 剪贴板不在图纸里，loadProject 不会清它 —— 测试之间必须显式复位，
  // 否则前一个用例复制的内容会漏到下一个用例（这也正是本轮踩到的坑）
  useDiagramStore.setState({ clipboard: null, selectedIds: [] })
})

describe('P1：批量新增与移动', () => {
  it('addNodes 一次写入多个节点且只占一条撤销记录', () => {
    const before = s().past.length
    s().addNodes([node('a'), node('b'), node('c')])
    expect(s().diagrams.erTotal.nodes).toHaveLength(3)
    expect(s().past.length).toBe(before + 1)
    s().undo()
    expect(s().diagrams.erTotal.nodes).toHaveLength(0)
  })

  it('moveMany 一次换一个 nodes 引用（拖 20 个节点只写一遍）', () => {
    s().addNodes([node('a', 0, 0), node('b', 200, 0)])
    const before = s().diagrams.erTotal.nodes
    s().moveMany([
      { id: 'a', x: 10, y: 10 },
      { id: 'b', x: 210, y: 10 }
    ])
    expect(s().diagrams.erTotal.nodes).not.toBe(before)
    expect(s().diagrams.erTotal.nodes[0]).toMatchObject({ x: 10, y: 10 })
    expect(s().diagrams.erTotal.nodes[1]).toMatchObject({ x: 210, y: 10 })
  })

  it('moveMany 没有任何实际位移时不换引用（避免无意义重渲染）', () => {
    s().addNodes([node('a', 5, 5)])
    const before = s().diagrams.erTotal.nodes
    s().moveMany([{ id: 'a', x: 5, y: 5 }])
    expect(s().diagrams.erTotal.nodes).toBe(before)
  })
})

describe('P1：对齐与分布', () => {
  it('对齐至少需要 2 个节点，且只写一条历史', () => {
    s().addNodes([node('a', 10, 0), node('b', 200, 100)])
    s().addNodes([node('c', 400, 0)])
    s().setSelected(['a', 'b', 'c'])
    const before = s().past.length
    s().align('left')
    expect(s().past.length).toBe(before + 1)
    expect(s().diagrams.erTotal.nodes.map((n) => n.x)).toEqual([10, 10, 10])
    // 一次撤销全部还原
    s().undo()
    expect(s().diagrams.erTotal.nodes.map((n) => n.x)).toEqual([10, 200, 400])
  })

  it('只选中 1 个节点时对齐不动任何东西，也不写历史', () => {
    s().addNodes([node('a', 10, 0)])
    s().setSelected(['a'])
    const before = s().past.length
    s().align('left')
    expect(s().past.length).toBe(before)
    expect(s().diagrams.erTotal.nodes[0].x).toBe(10)
  })

  it('已经对齐好的节点再次对齐不产生空的撤销条目', () => {
    s().addNodes([node('a', 0, 0), node('b', 0, 100)])
    s().setSelected(['a', 'b'])
    s().align('left') // 本来就都是 x=0
    const before = s().past.length
    s().align('left')
    expect(s().past.length).toBe(before)
  })

  it('分布需要 3 个节点', () => {
    s().addNodes([node('a', 0, 0), node('b', 150, 0)])
    s().setSelected(['a', 'b'])
    s().distribute('horizontal')
    expect(s().diagrams.erTotal.nodes[1].x).toBe(150)
  })

  it('锁定节点不参与对齐（锁定的语义就是别碰我）', () => {
    const a = node('a', 10, 0)
    const b = { ...node('b', 200, 0), locked: true }
    s().addNodes([a, b])
    s().setSelected(['a', 'b'])
    s().align('left')
    expect(s().diagrams.erTotal.nodes.find((n) => n.id === 'b')?.x).toBe(200)
  })
})

describe('P1：组合', () => {
  it('group 后同组节点一起被选中', () => {
    s().addNodes([node('a'), node('b'), node('c')])
    s().setSelected(['a', 'b'])
    s().group()
    const gid = s().diagrams.erTotal.nodes.find((n) => n.id === 'a')?.groupId
    expect(gid).toBeTruthy()
    expect(s().diagrams.erTotal.nodes.find((n) => n.id === 'b')?.groupId).toBe(gid)
    expect(s().diagrams.erTotal.nodes.find((n) => n.id === 'c')?.groupId).toBeUndefined()
  })

  it('删一个成员等于删整组（不留半个组合）', () => {
    s().addNodes([node('a'), node('b'), node('c')])
    s().setSelected(['a', 'b'])
    s().group()
    s().removeItems(['a'])
    const ids = s().diagrams.erTotal.nodes.map((n) => n.id)
    expect(ids).toEqual(['c'])
  })

  it('ungroup 清掉选中节点所属的组标记', () => {
    s().addNodes([node('a'), node('b')])
    s().setSelected(['a', 'b'])
    s().group()
    s().ungroup()
    expect(s().diagrams.erTotal.nodes.every((n) => !n.groupId)).toBe(true)
  })

  it('只有一个节点时 group 不生效', () => {
    s().addNodes([node('a')])
    s().setSelected(['a'])
    s().group()
    expect(s().diagrams.erTotal.nodes[0].groupId).toBeUndefined()
  })
})

describe('P1：层级', () => {
  it('首次改层级会把数组顺序固化成 zIndex（否则所有节点都算 0）', () => {
    s().addNodes([node('a'), node('b'), node('c')])
    s().setSelected(['a'])
    s().order('front')
    const nodes = s().diagrams.erTotal.nodes
    expect(nodes.map((n) => n.id)).toEqual(['b', 'c', 'a'])
    expect(nodes.map((n) => n.zIndex)).toEqual([0, 1, 2])
    // 排序结果稳定
    expect(sortByZ(nodes).map((n) => n.id)).toEqual(['b', 'c', 'a'])
  })

  it('置于底层 / 上移 / 下移', () => {
    s().addNodes([node('a'), node('b'), node('c')])
    s().setSelected(['b'])
    s().order('back')
    expect(s().diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['b', 'a', 'c'])
    s().order('forward')
    expect(s().diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c'])
    s().order('backward')
    expect(s().diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['b', 'a', 'c'])
  })

  it('sortByZ：没有任何 zIndex 时原样返回同一引用（旧图的数组顺序就是绘制顺序）', () => {
    const nodes = [node('a'), node('b')]
    expect(sortByZ(nodes)).toBe(nodes)
  })
})

describe('P1：剪贴板', () => {
  it('复制 → 粘贴得到独立副本，位置偏移，且不继承 sourceKey / 组合', () => {
    const src: Node = { ...node('a', 10, 20), sourceKey: 'table:users', groupId: 'g1' }
    s().addNodes([src])
    s().setSelected(['a'])
    s().copySelection()
    const ids = s().paste()
    expect(ids).toHaveLength(1)
    const pasted = s().diagrams.erTotal.nodes.find((n) => n.id === ids[0])
    expect(pasted).toBeTruthy()
    expect(pasted?.x).toBe(10 + PASTE_OFFSET)
    expect(pasted?.y).toBe(20 + PASTE_OFFSET)
    // 副本是用户新造的节点：留着 sourceKey 会让下次「生成」把它当成生成器节点覆盖掉
    expect(pasted?.sourceKey).toBeUndefined()
    expect(pasted?.groupId).toBeUndefined()
  })

  it('连按两次粘贴得到两份互不相同的副本，并且依次错开', () => {
    s().addNodes([node('a', 0, 0)])
    s().setSelected(['a'])
    s().copySelection()
    const first = s().paste()
    const second = s().paste()
    expect(first[0]).not.toBe(second[0])
    const n1 = s().diagrams.erTotal.nodes.find((n) => n.id === first[0])
    const n2 = s().diagrams.erTotal.nodes.find((n) => n.id === second[0])
    expect(n1?.x).toBe(PASTE_OFFSET)
    expect(n2?.x).toBe(PASTE_OFFSET * 2)
  })

  it('只带走两端都在选区内的连线（避免粘贴出指向不存在节点的边）', () => {
    s().addNodes([node('a'), node('b'), node('c')])
    s().addEdge({ id: 'e1', from: 'a', to: 'b' })
    s().addEdge({ id: 'e2', from: 'b', to: 'c' })
    s().setSelected(['a', 'b'])
    s().copySelection()
    const ids = s().paste()
    const pastedEdges = s().diagrams.erTotal.edges.filter((e) => ids.includes(e.from))
    expect(pastedEdges).toHaveLength(1)
    expect(ids).toContain(pastedEdges[0].from)
    expect(ids).toContain(pastedEdges[0].to)
  })

  it('剪切 = 复制 + 删除原件，且可一次撤销', () => {
    s().addNodes([node('a'), node('b')])
    s().setSelected(['a'])
    s().copySelection(true)
    expect(s().diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['b'])
    s().undo()
    expect(s().diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['a', 'b'])
  })

  it('剪贴板为空时粘贴什么也不做', () => {
    expect(s().paste()).toEqual([])
  })

  it('duplicateSelection 原地复制并偏移', () => {
    s().addNodes([node('a', 5, 5)])
    s().setSelected(['a'])
    const ids = s().duplicateSelection()
    expect(ids).toHaveLength(1)
    const copy = s().diagrams.erTotal.nodes.find((n) => n.id === ids[0])
    expect(copy).toMatchObject({ x: 5 + PASTE_OFFSET, y: 5 + PASTE_OFFSET })
  })
})

describe('P1：样式、锁定与隐藏', () => {
  it('setNodeStyle 写入样式覆盖，传 null 恢复主题', () => {
    s().addNodes([node('a')])
    s().setSelected(['a'])
    s().setNodeStyle(['a'], { fill: '#ffe4e6', stroke: '#e11d48' })
    expect(s().diagrams.erTotal.nodes[0].style).toEqual({ fill: '#ffe4e6', stroke: '#e11d48' })
    s().setNodeStyle(['a'], { strokeWidth: 3 })
    expect(s().diagrams.erTotal.nodes[0].style).toMatchObject({ fill: '#ffe4e6', strokeWidth: 3 })
    s().setNodeStyle(['a'], null)
    expect(s().diagrams.erTotal.nodes[0].style).toBeUndefined()
  })

  it('patchNodes 批量锁定 / 隐藏', () => {
    s().addNodes([node('a'), node('b')])
    s().patchNodes(['a', 'b'], { locked: true })
    expect(s().diagrams.erTotal.nodes.every((n) => n.locked)).toBe(true)
    s().patchNodes(['b'], { hidden: true })
    expect(s().diagrams.erTotal.nodes.find((n) => n.id === 'b')?.hidden).toBe(true)
  })

  it('selectAll 跳过隐藏与锁定节点（锁定就是"别碰我"）', () => {
    s().addNodes([node('a'), node('b'), { ...node('c'), locked: true }, { ...node('d'), hidden: true }])
    s().selectAll()
    expect(s().selectedIds.sort()).toEqual(['a', 'b'])
  })

  it('expandSelection 把同组节点并进选区', () => {
    s().addNodes([node('a'), node('b'), node('c')])
    s().setSelected(['a', 'b'])
    s().group()
    s().setSelected(['a'])
    s().expandSelection()
    expect(s().selectedIds.sort()).toEqual(['a', 'b'])
  })
})

describe('P1：持久化必须带上新字段', () => {
  it('project 往返后 groupId / zIndex / locked / hidden / style 都不丢', () => {
    const n: Node = {
      ...node('a'),
      groupId: 'g9',
      zIndex: 3,
      locked: true,
      hidden: true,
      style: { fill: '#abcdef', stroke: '#123456', strokeWidth: 2, dash: '6 4' }
    }
    s().loadProject({ erTotal: { ...createDiagram('erTotal', 'x'), nodes: [n], edges: [] } }, 'erTotal')
    const got = s().diagrams.erTotal.nodes[0]
    expect(got).toMatchObject({
      groupId: 'g9',
      zIndex: 3,
      locked: true,
      hidden: true
    })
    expect(got.style).toEqual({ fill: '#abcdef', stroke: '#123456', strokeWidth: 2, dash: '6 4' })
  })

  it('P1 新增图形类型不会被 sanitize 打回 entity（否则"存了再打开就变形"）', () => {
    const types = ['subprocess', 'database', 'document', 'manualInput', 'preparation', 'connector', 'annotation', 'swimlane'] as const
    const nodes: Node[] = types.map((t, i) => ({ ...node(`n${i}`), type: t }))
    s().loadProject({ erTotal: { ...createDiagram('erTotal', 'x'), nodes, edges: [] } }, 'erTotal')
    expect(s().diagrams.erTotal.nodes.map((n) => n.type)).toEqual([...types])
  })

  it('损坏的样式覆盖被丢弃而不是塞进渲染层', () => {
    const bad = { ...node('a'), style: { fill: 123, stroke: '', strokeWidth: 'fat', dash: 'x'.repeat(200) } } as unknown as Node
    s().loadProject({ erTotal: { ...createDiagram('erTotal', 'x'), nodes: [bad], edges: [] } }, 'erTotal')
    expect(s().diagrams.erTotal.nodes[0].style).toBeUndefined()
  })

  it('连线折点（waypoints）与走线方式往返保留，坏点被过滤', () => {
    s().loadProject(
      {
        erTotal: {
          ...createDiagram('erTotal', 'x'),
          nodes: [node('a'), node('b')],
          edges: [
            {
              id: 'e1',
              from: 'a',
              to: 'b',
              routing: 'curved',
              waypoints: [
                { x: 10, y: 10 },
                { x: NaN, y: 20 },
                { x: 30, y: 30 }
              ]
            }
          ]
        }
      },
      'erTotal'
    )
    const e = s().diagrams.erTotal.edges[0]
    expect(e.routing).toBe('curved')
    expect(e.waypoints).toEqual([
      { x: 10, y: 10 },
      { x: 30, y: 30 }
    ])
  })

  it('非法 routing 回落为 undefined（走缺省的正交路由）', () => {
    s().loadProject(
      {
        erTotal: {
          ...createDiagram('erTotal', 'x'),
          nodes: [node('a'), node('b')],
          edges: [{ id: 'e1', from: 'a', to: 'b', routing: '魔法' as unknown as 'curved' }]
        }
      },
      'erTotal'
    )
    expect(s().diagrams.erTotal.edges[0].routing).toBeUndefined()
  })

  it('旧项目文件（完全没有 P1 字段）照常打开', () => {
    const legacy = { erTotal: { ...createDiagram('erTotal', '旧图'), nodes: [node('a', 1, 2)], edges: [] } }
    s().loadProject(legacy, 'erTotal')
    const got = s().diagrams.erTotal.nodes[0]
    expect(got.x).toBe(1)
    expect(got.groupId).toBeUndefined()
    expect(got.style).toBeUndefined()
    expect(s().diagrams.erTotal.settings.smartGuides).toBe(true)
    // P1 新增开关全部有默认值
    expect(s().diagrams.erTotal.settings.blankDragPan).toBe(false)
  })
})
