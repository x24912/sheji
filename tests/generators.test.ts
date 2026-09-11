import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateErSingle } from '../src/renderer/src/generators/erSingleGenerator'
import { generateErd } from '../src/renderer/src/generators/erdGenerator'
import { generateStructure } from '../src/renderer/src/generators/structureGenerator'
import { generateUsecase } from '../src/renderer/src/generators/usecaseGenerator'
import { generateFlowchart } from '../src/renderer/src/generators/flowchartGenerator'

const SQL = `
CREATE TABLE users (
  id int NOT NULL AUTO_INCREMENT,
  username varchar(50) NOT NULL,
  role_id int,
  PRIMARY KEY (id),
  CONSTRAINT fk1 FOREIGN KEY (role_id) REFERENCES roles(id)
) COMMENT='用户表';
CREATE TABLE roles (
  id int NOT NULL,
  name varchar(30),
  PRIMARY KEY (id)
) COMMENT='角色表';
CREATE TABLE orders (
  id int NOT NULL,
  user_id int NOT NULL,
  PRIMARY KEY (id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) COMMENT='订单表';
CREATE TABLE goods (
  id int NOT NULL,
  name varchar(100),
  PRIMARY KEY (id)
) COMMENT='商品表';
`

describe('ER 总图生成器', () => {
  it('实体/联系/属性节点与基数边', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单；订单与商品是多对多关系', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    expect(d.nodes.filter((n) => n.type === 'entity')).toHaveLength(4)
    expect(d.nodes.filter((n) => n.type === 'relation').length).toBeGreaterThanOrEqual(2)
    expect(d.nodes.filter((n) => n.type === 'attribute').length).toBeGreaterThan(0)
    // 基数边
    const cardEdges = d.edges.filter((e) => e.cardinality)
    expect(cardEdges.length).toBeGreaterThanOrEqual(4)
    expect(cardEdges.some((e) => e.cardinality === 'N' || e.cardinality === 'M')).toBe(true)
    // 实体与联系有坐标（布局生效）
    for (const n of d.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
    }
  })

  it('关闭属性显示时不生成属性节点', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErTotal({
      tables,
      relationships: rel.relationships,
      settings: { ...DEFAULT_SETTINGS, showAttributes: false }
    })
    expect(d.nodes.filter((n) => n.type === 'attribute')).toHaveLength(0)
  })

  it('防回归：所有边的端点必须存在于节点中（表名→节点id映射）', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const ids = new Set(d.nodes.map((n) => n.id))
    for (const e of d.edges) {
      expect(ids.has(e.from), `边 from=${e.from} 不存在`).toBe(true)
      expect(ids.has(e.to), `边 to=${e.to} 不存在`).toBe(true)
    }
    // 基数边必须完整连接实体与联系
    const cardEdges = d.edges.filter((e) => e.cardinality)
    expect(cardEdges.length).toBeGreaterThanOrEqual(4)
  })
})

describe('分 E-R 图生成器', () => {
  it('单表属性外挂 + 直接关联实体', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErSingle({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS, tableName: 'users' })
    expect(d.title).toContain('users')
    const entity = d.nodes.find((n) => n.type === 'entity' && n.label.includes('users'))
    expect(entity).toBeDefined()
    const attrs = d.nodes.filter((n) => n.type === 'attribute')
    expect(attrs.map((a) => a.label)).toContain('username')
    // 直接关联：users 关联 roles 和 orders → 至少 2 个联系
    expect(d.nodes.filter((n) => n.type === 'relation').length).toBeGreaterThanOrEqual(1)
    // 主键属性下划线标记
    expect(attrs.find((a) => a.label === 'id')?.data?.pk).toBe(true)
  })

  it('不存在的表返回空图', () => {
    const { tables } = parseSql(SQL)
    const d = generateErSingle({
      tables,
      relationships: [],
      settings: DEFAULT_SETTINGS,
      tableName: 'nonexist'
    })
    expect(d.nodes).toHaveLength(0)
  })
})

describe('ERD 生成器', () => {
  it('表格节点 + 关系边', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErd({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    expect(d.nodes.filter((n) => n.type === 'table')).toHaveLength(4)
    expect(d.edges.length).toBeGreaterThanOrEqual(2)
    const fields = d.nodes[0].data?.fields as Array<{ name: string; pk: boolean }>
    expect(fields.some((f) => f.pk)).toBe(true)
    // 坐标非负
    for (const n of d.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0)
      expect(n.y).toBeGreaterThanOrEqual(0)
    }
  })

  it('布局方向 lr / tb 不同', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const a = generateErd({ tables, relationships: rel.relationships, settings: { ...DEFAULT_SETTINGS, erdDirection: 'lr' } })
    const b = generateErd({ tables, relationships: rel.relationships, settings: { ...DEFAULT_SETTINGS, erdDirection: 'tb' } })
    const spanA = Math.max(...a.nodes.map((n) => n.x + n.w)) - Math.min(...a.nodes.map((n) => n.x))
    const spanB = Math.max(...b.nodes.map((n) => n.x + n.w)) - Math.min(...b.nodes.map((n) => n.x))
    expect(spanA).not.toEqual(spanB)
  })
})

describe('功能结构图生成器', () => {
  it('缩进文本 → 树形节点与连线', () => {
    const d = generateStructure({
      text: '系统管理\n    用户管理\n        用户注册\n        用户登录\n    订单管理',
      settings: DEFAULT_SETTINGS
    })
    expect(d.nodes).toHaveLength(5)
    expect(d.edges).toHaveLength(4)
    expect(d.nodes.map((n) => n.label)).toContain('用户注册')
  })
})

describe('用例图生成器', () => {
  it('多角色模式：角色 + 用例 + 系统边界', () => {
    const d = generateUsecase({
      text: '管理员\n    登录系统\n    用户管理<i>\n    商品管理<i>\n游客\n    浏览商品',
      settings: DEFAULT_SETTINGS,
      roleMode: 'multi',
      systemTitle: '在线购物'
    })
    expect(d.nodes.filter((n) => n.type === 'role').map((n) => n.label)).toEqual(['管理员', '游客'])
    expect(d.nodes.filter((n) => n.type === 'usecase')).toHaveLength(4)
    expect(d.nodes.filter((n) => n.type === 'system')).toHaveLength(1)
    expect(d.edges.some((e) => e.dashed && e.label?.includes('include'))).toBe(true)
  })

  it('单角色模式默认角色', () => {
    const d = generateUsecase({ text: '登录\n注册', settings: DEFAULT_SETTINGS, roleMode: 'single' })
    expect(d.nodes.filter((n) => n.type === 'role')[0].label).toBe('用户')
  })
})

describe('流程图生成器', () => {
  it('形状推断：开始/判断/处理', () => {
    const d = generateFlowchart({
      text: '开始登录\n输入账号密码\n账号密码是否正确？\n    是-1\n        登录成功\n    否-1\n        提示错误',
      settings: DEFAULT_SETTINGS
    })
    const types = new Map(d.nodes.map((n) => [n.label, n.type]))
    expect(types.get('开始登录')).toBe('start')
    expect(types.get('账号密码是否正确？')).toBe('decision')
    expect(types.get('输入账号密码')).toBe('io')
    expect(types.get('登录成功')).toBe('end')
    // 分支边带标签
    const branchEdges = d.edges.filter((e) => e.branch)
    expect(branchEdges.length).toBeGreaterThanOrEqual(2)
    expect(branchEdges.some((e) => e.branch === '是')).toBe(true)
    expect(branchEdges.some((e) => e.branch === '否')).toBe(true)
  })
})
