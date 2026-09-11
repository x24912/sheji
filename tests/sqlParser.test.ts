import { describe, expect, it } from 'vitest'
import { parseSql, parseSqlFallback } from '../src/renderer/src/parsers/sqlParser'

const SAMPLE_SQL = `
-- 用户表
CREATE TABLE \`users\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT COMMENT '用户ID',
  \`username\` varchar(50) NOT NULL COMMENT '用户名',
  \`password\` varchar(100) DEFAULT NULL COMMENT '密码',
  \`role_id\` int(11) DEFAULT NULL COMMENT '角色ID',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_username\` (\`username\`),
  KEY \`idx_role\` (\`role_id\`),
  CONSTRAINT \`fk_user_role\` FOREIGN KEY (\`role_id\`) REFERENCES \`roles\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户表';

CREATE TABLE \`roles\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` varchar(30) NOT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色表';

CREATE TABLE \`orders\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`user_id\` int(11) NOT NULL,
  \`order_no\` varchar(32) NOT NULL,
  \`total\` decimal(10,2) DEFAULT '0.00',
  PRIMARY KEY (\`id\`),
  FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单表';
`

describe('parseSql 主解析', () => {
  it('解析多表 SQL，表名与注释正确', () => {
    const r = parseSql(SAMPLE_SQL)
    expect(r.errors).toEqual([])
    expect(r.tables.map((t) => t.name)).toEqual(['users', 'roles', 'orders'])
    expect(r.tables[0].comment).toBe('用户表')
    expect(r.tables[2].comment).toBe('订单表')
  })

  it('字段属性：主键/非空/自增/默认值/注释', () => {
    const r = parseSql(SAMPLE_SQL)
    const users = r.tables[0]
    expect(users.pk).toEqual(['id'])
    const id = users.columns.find((c) => c.name === 'id')!
    expect(id.primary).toBe(true)
    expect(id.autoIncrement).toBe(true)
    expect(id.notNull).toBe(true)
    expect(id.comment).toBe('用户ID')
    const pwd = users.columns.find((c) => c.name === 'password')!
    // DEFAULT NULL 语义上等价于无默认值
    expect(pwd.default).toBeUndefined()
  })

  it('表级 FOREIGN KEY 提取到字段', () => {
    const r = parseSql(SAMPLE_SQL)
    const users = r.tables[0]
    const roleId = users.columns.find((c) => c.name === 'role_id')!
    expect(roleId.foreign).toBe(true)
    expect(roleId.refTable).toBe('roles')
    expect(roleId.refColumn).toBe('id')
    const orders = r.tables[2]
    expect(orders.columns.find((c) => c.name === 'user_id')!.refTable).toBe('users')
  })

  it('复合主键与多列 FK', () => {
    const sql = `
      CREATE TABLE order_items (
        order_id int NOT NULL,
        goods_id int NOT NULL,
        num int DEFAULT 1,
        PRIMARY KEY (order_id, goods_id),
        FOREIGN KEY (order_id) REFERENCES orders(id),
        FOREIGN KEY (goods_id) REFERENCES goods(id)
      );
    `
    const r = parseSql(sql)
    expect(r.tables[0].pk).toEqual(['order_id', 'goods_id'])
    const oi = r.tables[0].columns
    expect(oi.find((c) => c.name === 'order_id')!.refTable).toBe('orders')
    expect(oi.find((c) => c.name === 'goods_id')!.refTable).toBe('goods')
  })

  it('UNIQUE 约束识别', () => {
    const r = parseSql(SAMPLE_SQL)
    expect(r.tables[0].columns.find((c) => c.name === 'username')!.unique).toBe(true)
  })

  it('十进制类型与默认值', () => {
    const r = parseSql(SAMPLE_SQL)
    const total = r.tables[2].columns.find((c) => c.name === 'total')!
    expect(total.type.toLowerCase()).toContain('decimal')
    expect(total.default).toBe('0.00')
  })

  it('空输入返回空结果', () => {
    const r = parseSql('   \n  ')
    expect(r.tables).toEqual([])
    expect(r.errors).toEqual([])
  })
})

describe('错误处理', () => {
  it('非建表语句不报错', () => {
    const r = parseSql('SELECT * FROM users;')
    expect(r.tables).toEqual([])
  })

  it('无法解析的建表语句给出行号提示', () => {
    const sql = 'CREATE TABLE bad (id int\n, name varchar) ;\nCREATE TABLE broken ((('
    const r = parseSql(sql)
    expect(r.errors.length).toBeGreaterThan(0)
    expect(r.errors[0].line).toBeGreaterThan(0)
  })
})

describe('parseSqlFallback 降级解析', () => {
  it('基础列解析', () => {
    const r = parseSqlFallback(`
      CREATE TABLE t1 (
        id int NOT NULL AUTO_INCREMENT COMMENT '主键',
        name varchar(50) DEFAULT '' COMMENT '名称',
        PRIMARY KEY (id)
      ) COMMENT='测试表';
    `)
    expect(r.tables).toHaveLength(1)
    const t = r.tables[0]
    expect(t.name).toBe('t1')
    expect(t.comment).toBe('测试表')
    expect(t.pk).toEqual(['id'])
    const id = t.columns.find((c) => c.name === 'id')!
    expect(id.autoIncrement).toBe(true)
    expect(id.notNull).toBe(true)
    expect(id.comment).toBe('主键')
  })

  it('表级外键解析', () => {
    const r = parseSqlFallback(`
      CREATE TABLE t2 (
        uid int,
        FOREIGN KEY (uid) REFERENCES users(id)
      );
    `)
    const col = r.tables[0].columns.find((c) => c.name === 'uid')!
    expect(col.foreign).toBe(true)
    expect(col.refTable).toBe('users')
  })

  it('字符串内逗号不误分割', () => {
    const r = parseSqlFallback(`CREATE TABLE t3 (a varchar(20) DEFAULT 'x,y', b int);`)
    expect(r.tables[0].columns.map((c) => c.name)).toEqual(['a', 'b'])
  })
})
