import { describe, it, expect, beforeEach } from 'vitest'
import {
  DEFAULT_SETTINGS,
  createDiagram,
  type Diagram,
  type NodeType,
  type StyleId
} from '../src/renderer/src/types/diagram'
import {
  EDGE_COLOR,
  FK_CHIP,
  MUTED_TEXT_COLOR,
  NODE_TEXT_COLOR,
  PK_CHIP,
  STROKE_WIDTH,
  SWIMLANE_HEADER_FILL,
  TABLE_ZEBRA,
  nodeTheme
} from '../src/renderer/src/theme/theme'
import { shapeSpec } from '../src/renderer/src/theme/shapeRegistry'
import { STYLE_IDS, resolveStyle } from '../src/renderer/src/theme/presets'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'
import { diagramToDrawio } from '../src/renderer/src/export/drawioExport'
import { useDiagramStore } from '../src/renderer/src/store/useDiagramStore'

/**
 * 外观风格（论文线稿）的验收断言。
 *
 * 两件事必须同时成立，缺一不可：
 *  1. `modern` 与 v0.9 的常量逐项相等 —— 老项目、老导出、老测试的渲染一个像素都不变；
 *  2. `paper` 真的是单色线稿 —— 不能有彩色填充 / 投影 / 斑马纹 / 彩色 PK·FK 胶囊。
 */

const ALL_TYPES: NodeType[] = [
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
  'subprocess',
  'database',
  'document',
  'manualInput',
  'preparation',
  'connector',
  'annotation',
  'swimlane',
  'swimlaneH',
  'swimlaneV'
]

/** 只用于导出断言的最小样例：处理 + 判断 + ERD 表 + 一条带标签的连线 */
function sample(style: StyleId): Diagram {
  const d = createDiagram('flowchart', '样例')
  d.settings = {
    ...DEFAULT_SETTINGS,
    style,
    fontFamily: style === 'paper' ? 'songti' : 'default',
    fontSize: style === 'paper' ? 12 : 13
  }
  d.nodes = [
    { id: 'a', type: 'process', label: '浏览/搜索', x: 0, y: 0, w: 120, h: 50 },
    { id: 'b', type: 'decision', label: '是否登录？', x: 220, y: 10, w: 140, h: 60 },
    {
      id: 'c',
      type: 'table',
      label: 'users',
      x: 440,
      y: 0,
      w: 180,
      h: 100,
      data: {
        fields: [
          { name: 'id', type: 'INT', pk: true, fk: false },
          { name: 'role_id', type: 'INT', pk: false, fk: true }
        ]
      }
    }
  ]
  d.edges = [{ id: 'e1', from: 'a', to: 'b', label: '是', arrow: 'end' }]
  return d
}

describe('modern 风格与 v0.9 的常量逐项一致（旧图不变样）', () => {
  const m = resolveStyle('modern')

  it('文字 / 连线 / 描边 / 画布色都还是原来的常量', () => {
    expect(m.text).toBe(NODE_TEXT_COLOR)
    expect(m.muted).toBe(MUTED_TEXT_COLOR)
    expect(m.edge).toBe(EDGE_COLOR)
    expect(m.edgeWidth).toBe(1.4)
    expect(m.strokeWidth).toBe(STROKE_WIDTH)
    expect(m.swimlaneHeader).toBe(SWIMLANE_HEADER_FILL)
    expect(m.table.zebra).toBe(TABLE_ZEBRA)
    expect(m.table.pk).toEqual(PK_CHIP)
    expect(m.table.fk).toEqual(FK_CHIP)
    expect(m.table.mark).toBe('chip')
    expect(m.label.radius).toBe('half')
    expect(m.label.border).toBe('#e2e8f0')
  })

  it('每种图形的配色 / 圆角 / 投影都直接来自 shapeRegistry', () => {
    for (const t of ALL_TYPES) {
      expect(m.nodeTheme(t)).toEqual(nodeTheme(t))
      expect(m.radiusOf(t)).toBe(shapeSpec(t).radius)
      expect(m.shadowOf(t)).toBe(shapeSpec(t).shadow)
    }
  })

  it('可选风格列表包含现代与论文两种，未知值回落现代', () => {
    expect(STYLE_IDS).toContain('modern')
    expect(STYLE_IDS).toContain('paper')
    expect(resolveStyle(undefined).id).toBe('modern')
    expect(resolveStyle('不存在的风格' as StyleId).id).toBe('modern')
  })
})

describe('paper 风格是真正的单色线稿', () => {
  const p = resolveStyle('paper')

  it('纯黑 1px + 白底 + 无投影 + 直角', () => {
    expect(p.monochrome).toBe(true)
    expect(p.text).toBe('#000000')
    expect(p.edge).toBe('#000000')
    expect(p.edgeWidth).toBe(1)
    expect(p.strokeWidth).toBe(1)
    expect(p.canvasBg).toBe('#ffffff')
    expect(p.shadow).toBe(false)
    expect(p.radius).toBe(0)
    for (const t of ALL_TYPES) expect(p.shadowOf(t)).toBe(false)
    for (const t of ALL_TYPES) expect(p.radiusOf(t)).toBe(0)
  })

  it('所有节点都是白底黑线（纯文本节点不画底）', () => {
    for (const t of ALL_TYPES) {
      const theme = p.nodeTheme(t)
      if (t === 'text' || t === 'annotation') {
        expect(theme.fill).toBe('none')
        expect(theme.stroke).toBe('none')
      } else {
        expect(theme.fill).toBe('#ffffff')
        expect(theme.stroke).toBe('#000000')
      }
    }
  })

  it('PK/FK 变成纯黑文字，不再有彩色胶囊与斑马纹', () => {
    expect(p.table.mark).toBe('text')
    expect(p.table.zebra).toBeNull()
    expect(p.table.headerText).toBe('#000000')
    expect(p.table.pk).toEqual({ fill: 'none', text: '#000000' })
    expect(p.table.fk).toEqual({ fill: 'none', text: '#000000' })
  })

  it('推荐排版是宋体 12（切换风格时一起套用）', () => {
    expect(p.font).toEqual({ family: 'songti', size: 12 })
  })
})

describe('导出跟随风格', () => {
  it('论文线稿 SVG：白底黑线、无彩色、无投影、无渐变、PK/FK 纯文字', () => {
    const svg = diagramToSvg(sample('paper'))
    expect(svg).toContain('fill="#ffffff"')
    expect(svg).toContain('stroke="#000000"')
    expect(svg).toContain('SimSun')
    // 不允许出现任何彩色（节点主题色 / 连线灰蓝 / 红色 PK 胶囊）
    for (const color of ['#e8f1ff', '#fff7e8', '#2f6feb', '#d68b1f', '#64748b', '#fee2e2', '#dbeafe', '#475569']) {
      expect(svg).not.toContain(color)
    }
    // 线稿风不投影，节点上不应挂 filter
    expect(svg).not.toContain('filter="url(#')
    // 表头是白底 + 黑线，不再用渐变
    expect(svg).not.toContain('linearGradient')
    // PK/FK 只是文字，没有底色矩形
    expect(svg).toContain('>PK<')
    expect(svg).toContain('>FK<')
    // 连线标签是白底方块、不描边
    expect(svg).toContain('stroke="none"')
  })

  it('现代风 SVG 仍是原来的彩色 + 投影 + 彩色胶囊（回归保护）', () => {
    const svg = diagramToSvg(sample('modern'))
    expect(svg).toContain('fill="#e8f1ff"') // process 淡蓝
    expect(svg).toContain('stroke="#64748b"') // 连线灰蓝
    expect(svg).toContain('filter="url(#') // 节点投影
    expect(svg).toContain('linearGradient') // 表头渐变
    expect(svg).toContain('#fee2e2') // PK 胶囊浅红
    expect(svg).toContain("fill=\"#ffffff\" fill-opacity=\"0.96\" stroke=\"#e2e8f0\"") // 标签胶囊
  })

  it('论文线稿 drawio 显式写死黑白字色；现代风不加这些字段（保持旧输出）', () => {
    const paper = diagramToDrawio(sample('paper'))
    expect(paper).toContain('strokeColor=#000000')
    expect(paper).toContain('fontColor=#000000')
    expect(paper).toContain('fontFamily=SimSun')
    const modern = diagramToDrawio(sample('modern'))
    expect(modern).not.toContain('strokeColor=')
  })
})

describe('风格切换与旧项目兼容', () => {
  beforeEach(() => {
    useDiagramStore.getState().resetAll()
  })

  it('applyStyle(all) 把风格与推荐字体写到全部八张图', () => {
    useDiagramStore.getState().applyStyle('paper', true)
    const diagrams = useDiagramStore.getState().diagrams
    const kinds = Object.keys(diagrams)
    expect(kinds).toHaveLength(8)
    for (const kind of kinds) {
      expect(diagrams[kind].settings.style).toBe('paper')
      expect(diagrams[kind].settings.fontFamily).toBe('songti')
      expect(diagrams[kind].settings.fontSize).toBe(12)
    }
    // 只切当前图时，其它图保持原样
    useDiagramStore.getState().applyStyle('modern', false)
    const active = useDiagramStore.getState().activeKind
    expect(useDiagramStore.getState().diagrams[active].settings.style).toBe('modern')
    expect(useDiagramStore.getState().diagrams[active].settings.fontFamily).toBe('default')
  })

  it('切换风格不写撤销历史（Ctrl+Z 不该撤销换皮肤）', () => {
    const before = useDiagramStore.getState().past.length
    useDiagramStore.getState().applyStyle('paper', true)
    useDiagramStore.getState().applyStyle('modern', true)
    expect(useDiagramStore.getState().past.length).toBe(before)
  })

  it('旧项目文件没有 style 字段时自动回落 modern', () => {
    const legacy = {
      erTotal: {
        id: 'legacy',
        kind: 'erTotal',
        title: '旧图',
        nodes: [],
        edges: [],
        // 旧版本 settings 里根本没有 style 字段
        settings: { fontSize: 15, entityW: 120 }
      }
    } as unknown as Record<string, Diagram>
    useDiagramStore.getState().loadProject(legacy, 'erTotal')
    const s = useDiagramStore.getState().diagrams.erTotal.settings
    expect(s.style).toBe('modern')
    expect(s.fontSize).toBe(15)
    expect(s.entityW).toBe(120)
    // 其余缺省字段照常补齐
    expect(s.entityH).toBe(DEFAULT_SETTINGS.entityH)
  })

  it('项目文件里的 style 被改坏时也回落 modern（不出现"两个按钮都没选中"）', () => {
    const broken = {
      erTotal: {
        id: 'broken',
        kind: 'erTotal',
        title: '坏文件',
        nodes: [],
        edges: [],
        settings: { style: 'neon' }
      }
    } as unknown as Record<string, Diagram>
    useDiagramStore.getState().loadProject(broken, 'erTotal')
    expect(useDiagramStore.getState().diagrams.erTotal.settings.style).toBe('modern')
  })
})
