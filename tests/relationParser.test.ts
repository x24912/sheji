import { describe, expect, it } from 'vitest'
import type { Table } from '../src/renderer/src/parsers/sqlParser'
import { inferForeignKeys } from '../src/renderer/src/parsers/fkInfer'
import { mergeRelationships, parseRelations } from '../src/renderer/src/parsers/relationParser'

function makeTables(): Table[] {
  return [
    {
      name: 'users',
      comment: '用户表',
      pk: ['id'],
      columns: [
        { name: 'id', type: 'int', primary: true, foreign: false, notNull: true, unique: false, autoIncrement: true },
        { name: 'role_id', type: 'int', primary: false, foreign: false, notNull: false, unique: false, autoIncrement: false }
      ]
    },
    {
      name: 'roles',
      comment: '角色表',
      pk: ['id'],
      columns: [
        { name: 'id', type: 'int', primary: true, foreign: false, notNull: true, unique: false, autoIncrement: true }
      ]
    },
    {
      name: 'orders',
      comment: '订单表',
      pk: ['id'],
      columns: [
        { name: 'id', type: 'int', primary: true, foreign: false, notNull: true, unique: false, autoIncrement: true },
        { name: 'user_id', type: 'int', primary: false, foreign: false, notNull: true, unique: false, autoIncrement: false }
      ]
    },
    {
      name: 'goods',
      comment: '商品表',
      pk: ['id'],
      columns: [
        { name: 'id', type: 'int', primary: true, foreign: false, notNull: true, unique: false, autoIncrement: true }
      ]
    },
    {
      name: 'order_items',
      comment: '订单明细表',
      pk: ['id'],
      columns: [
        { name: 'id', type: 'int', primary: true, foreign: false, notNull: true, unique: false, autoIncrement: true },
        { name: 'order_id', type: 'int', primary: false, foreign: false, notNull: true, unique: false, autoIncrement: false },
        { name: 'goods_id', type: 'int', primary: false, foreign: false, notNull: true, unique: false, autoIncrement: false }
      ]
    }
  ]
}

describe('inferForeignKeys 命名推断', () => {
  it('user_id → users、order_id → orders（from 恒为 1 端）', () => {
    const rels = inferForeignKeys(makeTables())
    const keys = rels.map((r) => `${r.from}->${r.to}`)
    expect(keys).toContain('users->orders')
    expect(keys).toContain('orders->order_items')
    expect(keys).toContain('goods->order_items')
  })

  it('不推断自引用', () => {
    const tables = makeTables()
    tables[0].columns.push({
      name: 'users_id',
      type: 'int',
      primary: false,
      foreign: false,
      notNull: false,
      unique: false,
      autoIncrement: false
    })
    const rels = inferForeignKeys(tables)
    expect(rels.some((r) => r.from === 'users' && r.to === 'users')).toBe(false)
  })
})

describe('parseRelations 中文句式', () => {
  const tables = makeTables()

  it('一对多：一个用户拥有多个订单', () => {
    const r = parseRelations('一个用户拥有多个订单', tables)
    expect(r.errors).toEqual([])
    expect(r.relationships).toEqual([
      { from: 'users', to: 'orders', cardinality: '1:N', label: expect.anything(), source: 'text' }
    ])
  })

  it('多对多：用户与商品是多对多关系', () => {
    const r = parseRelations('用户与商品是多对多关系', tables)
    expect(r.relationships[0]).toMatchObject({ from: 'users', to: 'goods', cardinality: 'N:M', source: 'text' })
  })

  it('一对一：每个用户对应一个角色', () => {
    const r = parseRelations('每个用户对应一个角色', tables)
    expect(r.relationships[0]).toMatchObject({ from: 'users', to: 'roles', cardinality: '1:1', source: 'text' })
  })

  it('符号格式：用户(1:N)订单', () => {
    const r = parseRelations('用户(1:N)订单；角色(N:M)商品', tables)
    expect(r.relationships).toHaveLength(2)
    expect(r.relationships[0]).toMatchObject({ from: 'users', to: 'orders', cardinality: '1:N' })
    expect(r.relationships[1]).toMatchObject({ from: 'roles', to: 'goods', cardinality: 'N:M' })
  })

  it('多对一归一为反向 1:N', () => {
    const r = parseRelations('订单与用户是多对一关系', tables)
    expect(r.relationships[0]).toMatchObject({ from: 'users', to: 'orders', cardinality: '1:N' })
  })

  it('多个句子用分号分隔', () => {
    const r = parseRelations('一个用户拥有多个订单；一个订单包含多个商品', tables)
    expect(r.relationships).toHaveLength(2)
  })

  it('未匹配表名时给出可读错误', () => {
    const r = parseRelations('一个管理员管理多个用户', tables)
    expect(r.errors.length).toBeGreaterThan(0)
    expect(r.errors[0]).toContain('管理员')
  })

  it('别名重叠：句中有“社团”和“社团活动”时正确识别两个实体', () => {
    const ts: Table[] = [
      { name: 'clubs_club', comment: '社团表', pk: ['id'], columns: [] },
      { name: 'events_activity', comment: '社团活动表', pk: ['id'], columns: [] }
    ]
    const r = parseRelations('一个社团拥有多个社团活动', ts)
    expect(r.errors).toEqual([])
    expect(r.relationships[0]).toMatchObject({ from: 'clubs_club', to: 'events_activity', cardinality: '1:N' })
  })

  it('中文表注释别名匹配：用户表', () => {
    const r = parseRelations('用户表与订单表是一对多', tables)
    expect(r.relationships[0]).toMatchObject({ from: 'users', to: 'orders', cardinality: '1:N' })
  })
})

describe('mergeRelationships 合并去重', () => {
  it('FK + 推断 + 文本合并，按 (from,to) 去重', () => {
    const tables = makeTables()
    // orders.user_id 无显式 FK → 推断出 orders->users；文本描述同方向
    const r = mergeRelationships(tables, '一个用户拥有多个订单', { autoInfer: true })
    const keys = r.relationships.map((x) => `${x.from}->${x.to}`)
    expect(keys.filter((k) => k === 'users->orders')).toHaveLength(1)
    // 文本优先：保留 text 来源
    const usersOrders = r.relationships.find((x) => x.from === 'users' && x.to === 'orders')
    expect(usersOrders?.source).toBe('text')
    expect(r.errors).toEqual([])
  })
})
