import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseDfd } from '../src/renderer/src/parsers/dfdParser'
import { generateDfd0, generateDfd1, generateDfdTop } from '../src/renderer/src/generators/dfdGenerator'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'
import { SAMPLE_DFD0, SAMPLE_DFD1, SAMPLE_DFD_TOP } from '../src/renderer/src/parsers/dfdSamples'

const settings = { ...DEFAULT_SETTINGS }
const paper = { ...DEFAULT_SETTINGS, style: 'paper' as const, fontFamily: 'songti' as const, fontSize: 12 }

function overlaps(boxes: Array<{ x: number; y: number; w: number; h: number }>): boolean {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) return true
    }
  }
  return false
}

describe('数据流图输入解析', () => {
  it('顶层图：系统 / 外部实体 / 数据流', () => {
    const spec = parseDfd(SAMPLE_DFD_TOP)
    expect(spec.system).toContain('Spark')
    expect(spec.externals.map((e) => e.name)).toEqual(['管理员', '用户'])
    expect(spec.flows).toHaveLength(4)
    expect(spec.flows[0]).toMatchObject({ from: '管理员', to: '系统', label: '广告管理' })
  })

  it('0 层图：处理自动编号、数据存储 D 编号、分流标签', () => {
    const spec = parseDfd(SAMPLE_DFD0)
    expect(spec.processes.map((p) => p.code)).toEqual(['1', '2', '3'])
    expect(spec.stores.map((s) => s.code)).toEqual(['D1', 'D2'])
    expect(spec.flows).toHaveLength(8)
    expect(spec.flows[1]).toMatchObject({ from: '1 广告投放', to: 'D1 点击信息', label: '广告信息' })
  })

  it('宽容写法：没写编号自动补、箭头用 →、注释行忽略', () => {
    const spec = parseDfd(`# 这是注释
外部实体：顾客
处理：下单
数据存储：订单表
数据流：
顾客 → 下单：提交订单
下单 → 订单表：写入订单`)
    expect(spec.processes[0]).toEqual({ code: '1', name: '下单' })
    expect(spec.stores[0]).toEqual({ code: 'D1', name: '订单表' })
    expect(spec.flows).toHaveLength(2)
  })

  it('1 层图：父加工 + 带小数点的子加工编号', () => {
    const spec = parseDfd(SAMPLE_DFD1)
    expect(spec.parent).toEqual({ code: '1', name: '广告投放' })
    expect(spec.processes.map((p) => p.code)).toEqual(['1.1', '1.2', '1.3'])
    expect(spec.flows).toHaveLength(6)
  })
})

describe('顶层数据流图生成', () => {
  const spec = parseDfd(SAMPLE_DFD_TOP)
  const { diagram, warnings } = generateDfdTop({ spec, settings })

  it('一个系统加工 + 两个外部实体 + 四条数据流', () => {
    expect(warnings).toEqual([])
    expect(diagram.kind).toBe('dfdTop')
    expect(diagram.nodes.filter((n) => n.type === 'process')).toHaveLength(1)
    expect(diagram.nodes.filter((n) => n.type === 'external')).toHaveLength(2)
    expect(diagram.edges).toHaveLength(4)
    expect(diagram.edges.every((e) => e.arrow === 'end')).toBe(true)
  })

  it('每条连线两端都指向真实节点，且带标签', () => {
    const ids = new Set(diagram.nodes.map((n) => n.id))
    for (const e of diagram.edges) {
      expect(ids.has(e.from)).toBe(true)
      expect(ids.has(e.to)).toBe(true)
      expect(e.label).toBeTruthy()
    }
  })

  it('外部实体不重叠，系统在中间', () => {
    const externals = diagram.nodes.filter((n) => n.type === 'external')
    expect(overlaps(externals)).toBe(false)
    const sys = diagram.nodes.find((n) => n.type === 'process')!
    expect(sys.x).toBeLessThan(0)
    for (const e of externals) expect(Math.abs(e.x)).toBeGreaterThan(0)
  })

  it('源键稳定：同样输入生成两次，sourceKey 集合一致', () => {
    const again = generateDfdTop({ spec, settings }).diagram
    const keys = (d: typeof diagram): string[] => d.nodes.map((n) => n.sourceKey ?? '').sort()
    expect(keys(again)).toEqual(keys(diagram))
  })
})

describe('0 层数据流图生成', () => {
  const spec = parseDfd(SAMPLE_DFD0)
  const { diagram, warnings } = generateDfd0({ spec, settings })

  it('三加工 + 两数据存储 + 两外部实体 + 八条数据流', () => {
    expect(warnings).toEqual([])
    expect(diagram.kind).toBe('dfd0')
    expect(diagram.nodes.filter((n) => n.type === 'dfdProcess')).toHaveLength(3)
    expect(diagram.nodes.filter((n) => n.type === 'dataStore')).toHaveLength(2)
    expect(diagram.nodes.filter((n) => n.type === 'external')).toHaveLength(2)
    expect(diagram.edges).toHaveLength(8)
  })

  it('处理带编号 1/2/3，数据存储带 D1/D2', () => {
    const codes = diagram.nodes.filter((n) => n.data?.code).map((n) => n.data!.code)
    expect(codes).toEqual(expect.arrayContaining(['1', '2', '3', 'D1', 'D2']))
  })

  it('分层排布：节点互不重叠，坐标都是有限数', () => {
    for (const n of diagram.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
    }
    expect(overlaps(diagram.nodes)).toBe(false)
  })

  it('每条数据流都能落到真实节点上', () => {
    const ids = new Set(diagram.nodes.map((n) => n.id))
    for (const e of diagram.edges) {
      expect(ids.has(e.from)).toBe(true)
      expect(ids.has(e.to)).toBe(true)
    }
  })

  it('找不到的端点不会让生成失败，只回报警告', () => {
    const bad = parseDfd(`处理：1 广告投放
数据存储：D1 点击信息
数据流：
  1 广告投放 -> 不存在的加工：数据`)
    const res = generateDfd0({ spec: bad, settings })
    expect(res.diagram.nodes.length).toBeGreaterThan(0)
    expect(res.diagram.edges).toHaveLength(0)
    expect(res.warnings[0]).toContain('不存在的加工')
  })
})

describe('1 层数据流图生成', () => {
  const spec = parseDfd(SAMPLE_DFD1)
  const { diagram, warnings } = generateDfd1({ spec, settings })

  it('三个子加工 + 一个数据存储 + 两个外部实体 + 六条数据流', () => {
    expect(warnings).toEqual([])
    expect(diagram.kind).toBe('dfd1')
    expect(diagram.nodes.filter((n) => n.type === 'dfdProcess')).toHaveLength(3)
    expect(diagram.nodes.filter((n) => n.type === 'dataStore')).toHaveLength(1)
    expect(diagram.nodes.filter((n) => n.type === 'external')).toHaveLength(2)
    expect(diagram.edges).toHaveLength(6)
  })

  it('子加工编号是 1.1 / 1.2 / 1.3，标题带父加工', () => {
    const codes = diagram.nodes.filter((n) => n.type === 'dfdProcess').map((n) => n.data?.code)
    expect(codes).toEqual(expect.arrayContaining(['1.1', '1.2', '1.3']))
    expect(diagram.title).toContain('1 广告投放')
  })

  it('只写 1/2 时按父加工自动补成 1.1/1.2', () => {
    const s2 = parseDfd(`父加工：1 广告投放
子加工：广告创建；广告审核
数据流：
  广告创建 -> 广告审核：待审广告`)
    const d2 = generateDfd1({ spec: s2, settings }).diagram
    const codes = d2.nodes.filter((n) => n.type === 'dfdProcess').map((n) => n.data?.code)
    expect(codes).toEqual(['1.1', '1.2'])
  })

  it('节点互不重叠', () => {
    expect(overlaps(diagram.nodes)).toBe(false)
  })
})

describe('数据流图的画布 / 导出', () => {
  it('论文线稿导出里能画出编号表头与 D1 编号格', () => {
    const spec = parseDfd(SAMPLE_DFD0)
    const { diagram } = generateDfd0({ spec, settings: paper })
    const svg = diagramToSvg(diagram)
    expect(svg).toContain('>D1<')
    expect(svg).toContain('>1<')
    expect(svg).toContain('SimSun')
    expect(svg).toContain('stroke="#000000"')
    // 处理框的表头分隔线、数据存储的编号格分隔线都在
    expect(svg.match(/stroke="#000000" stroke-width="1"/g)?.length ?? 0).toBeGreaterThanOrEqual(5)
  })
})
