import { memo } from 'react'
import type { DiagramKind } from '../../types/diagram'
import type { Table } from '../../parsers/sqlParser'
import { SAMPLE_DFD0, SAMPLE_DFD1, SAMPLE_DFD_TOP } from '../../parsers/dfdSamples'

export const SAMPLE_SQL = `-- 用户表
CREATE TABLE \`users\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT COMMENT '用户ID',
  \`username\` varchar(50) NOT NULL COMMENT '用户名',
  \`password\` varchar(100) DEFAULT NULL COMMENT '密码',
  \`role_id\` int(11) DEFAULT NULL COMMENT '角色ID',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_username\` (\`username\`),
  CONSTRAINT \`fk_user_role\` FOREIGN KEY (\`role_id\`) REFERENCES \`roles\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户表';

CREATE TABLE \`roles\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` varchar(30) NOT NULL COMMENT '角色名',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色表';

CREATE TABLE \`orders\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT COMMENT '订单ID',
  \`user_id\` int(11) NOT NULL COMMENT '下单用户',
  \`order_no\` varchar(32) NOT NULL COMMENT '订单号',
  \`total\` decimal(10,2) DEFAULT '0.00' COMMENT '总金额',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单表';

CREATE TABLE \`goods\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` varchar(100) NOT NULL COMMENT '商品名',
  \`price\` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品表';

CREATE TABLE \`order_items\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`order_id\` int(11) NOT NULL,
  \`goods_id\` int(11) NOT NULL,
  \`num\` int(11) NOT NULL DEFAULT 1 COMMENT '数量',
  PRIMARY KEY (\`id\`),
  FOREIGN KEY (\`order_id\`) REFERENCES \`orders\` (\`id\`),
  FOREIGN KEY (\`goods_id\`) REFERENCES \`goods\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单明细表';`

export const SAMPLE_REL = '一个用户拥有多个订单；一个订单包含多个商品；一个用户对应一个角色'

export const SAMPLE_STRUCTURE = `在线购物系统
    用户管理
        用户注册
        用户登录
        个人信息维护
    商品管理
        商品浏览
        商品搜索
    订单管理
        购物车管理
        订单提交
        订单查询
    后台管理
        用户管理
        商品上架
        订单处理`

export const SAMPLE_USECASE = `管理员
    登录系统
    用户管理<i>
    商品管理<i>
    订单处理
普通用户
    注册
    登录
    浏览商品
    下单购买<e>
游客
    浏览商品
    搜索商品`

export const SAMPLE_FLOWCHART = `开始登录
输入账号和密码
提交登录请求
账号密码是否正确？
    是-2
        登录成功
        进入首页
    否-3
        提示账号或密码错误
        返回重新输入`

export const USECASE_TEMPLATES: Array<{ name: string; text: string; systemTitle: string }> = [
  {
    name: '通用后台管理',
    systemTitle: '后台管理系统',
    text: `管理员
    登录系统
    用户管理<i>
    角色管理<i>
    数据统计
    系统设置<e>`
  },
  {
    name: '商城系统',
    systemTitle: '在线商城系统',
    text: `管理员
    商品管理
    订单处理
    用户管理<i>
普通用户
    注册
    登录
    浏览商品
    下单购买<e>
游客
    浏览商品`
  }
]

export interface Inputs {
  sql: string
  rel: string
  structure: string
  usecase: string
  flowchart: string
  /** 顶层数据流图文本（与 0 层图分开存：两张图的内容结构不同，切换标签不该互相覆盖） */
  dfdTop: string
  /** 0 层数据流图文本 */
  dfd0: string
  /** 1 层数据流图文本（展开某一个父加工） */
  dfd1: string
  usecaseRoleMode: 'single' | 'multi'
  systemTitle: string
}

export const EMPTY_INPUTS: Inputs = {
  sql: '',
  rel: '',
  structure: '',
  usecase: '',
  flowchart: '',
  dfdTop: '',
  dfd0: '',
  dfd1: '',
  usecaseRoleMode: 'multi',
  systemTitle: '在线商城系统'
}

interface InputPanelProps {
  kind: DiagramKind
  inputs: Inputs
  setInputs: (patch: Partial<Inputs>) => void
  onGenerate: () => void
  tables: Table[]
  selectedTable: string
  setSelectedTable: (name: string) => void
}

const textareaStyle: React.CSSProperties = {
  width: '100%',
  minHeight: 120,
  border: '1px solid #d5d9de',
  borderRadius: 6,
  padding: 8,
  fontSize: 12,
  fontFamily: 'Consolas, "Courier New", monospace',
  resize: 'vertical',
  lineHeight: 1.5,
  background: '#fbfcfe'
}

const btnPrimary: React.CSSProperties = {
  width: '100%',
  padding: '8px 0',
  background: '#1a73e8',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  fontSize: 13,
  fontWeight: 600
}

const btnGhost: React.CSSProperties = {
  padding: '4px 10px',
  border: '1px solid #d5d9de',
  borderRadius: 5,
  background: '#fff',
  fontSize: 12
}

function InputPanelImpl(props: InputPanelProps): JSX.Element {
  const { kind, inputs, setInputs, onGenerate, tables, selectedTable, setSelectedTable } = props

  const title = (() => {
    switch (kind) {
      case 'erTotal':
        return '建表 SQL + 表间关系描述 → E-R 总图'
      case 'erSingle':
        return '建表 SQL + 表间关系描述 → 分 E-R 图'
      case 'erd':
        return '建表 SQL → ERD 表关系图'
      case 'structure':
        return '功能结构文本（空格缩进控制层级）→ 功能结构图'
      case 'usecase':
        return '角色用例文本（<i> include / <e> extend）→ 用例图'
      case 'flowchart':
        return '流程文本（判断节点下用 是-x / 否-x 写分支）→ 业务流程图'
      case 'dfdTop':
        return '系统 + 外部实体 + 数据流 → 顶层数据流图'
      case 'dfd0':
        return '外部实体 / 处理 / 数据存储 / 数据流 → 0 层数据流图'
      case 'dfd1':
        return '父加工 + 子加工（1.1 / 1.2 …）+ 数据流 → 1 层数据流图'
    }
  })()

  /**
   * 三个 DFD 图种共用一块输入区，但文本分开存：
   * 顶层图要「系统」，0 层图要「处理」，1 层图要「父加工 + 子加工」，
   * 切标签时互相覆盖会让人以为输入丢了。
   */
  const dfdValue = kind === 'dfdTop' ? inputs.dfdTop : kind === 'dfd0' ? inputs.dfd0 : inputs.dfd1
  const dfdPatch = (v: string): Partial<Inputs> =>
    kind === 'dfdTop' ? { dfdTop: v } : kind === 'dfd0' ? { dfd0: v } : { dfd1: v }
  const dfdSample = kind === 'dfdTop' ? SAMPLE_DFD_TOP : kind === 'dfd0' ? SAMPLE_DFD0 : SAMPLE_DFD1

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12 }}>
      <div style={{ fontSize: 12, color: '#666', fontWeight: 600 }}>{title}</div>

      {(kind === 'erTotal' || kind === 'erSingle' || kind === 'erd') && (
        <>
          <textarea
            value={inputs.sql}
            onChange={(e) => setInputs({ sql: e.target.value })}
            placeholder={'粘贴建表 SQL（CREATE TABLE ...），支持多张表；\n自动识别主键、外键与字段注释'}
            style={{ ...textareaStyle, minHeight: 220 }}
          />
          <textarea
            value={inputs.rel}
            onChange={(e) => setInputs({ rel: e.target.value })}
            placeholder={'表间关系描述（可留空，自动从外键推断）：\n一个用户拥有多个订单\n一个订单包含多个商品\n用户与商品是多对多关系'}
            style={{ ...textareaStyle, minHeight: 80 }}
          />
          {kind === 'erSingle' && tables.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12 }}>当前表：</span>
              <select
                value={selectedTable}
                onChange={(e) => setSelectedTable(e.target.value)}
                style={{ flex: 1, padding: '5px 8px', border: '1px solid #d5d9de', borderRadius: 5, fontSize: 12 }}
              >
                {tables.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.comment ? `${t.name}（${t.comment}）` : t.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btnGhost} onClick={() => setInputs({ sql: SAMPLE_SQL, rel: SAMPLE_REL })}>
              加载示例
            </button>
            <button style={btnGhost} onClick={() => setInputs({ sql: '', rel: '' })}>
              清空
            </button>
          </div>
        </>
      )}

      {kind === 'structure' && (
        <>
          <textarea
            value={inputs.structure}
            onChange={(e) => setInputs({ structure: e.target.value })}
            placeholder={'输入功能结构，空格缩进控制层级：\n系统名称\n    模块一\n        功能1\n        功能2\n    模块二'}
            style={{ ...textareaStyle, minHeight: 240 }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btnGhost} onClick={() => setInputs({ structure: SAMPLE_STRUCTURE })}>
              加载示例
            </button>
            <button style={btnGhost} onClick={() => setInputs({ structure: '' })}>
              清空
            </button>
          </div>
        </>
      )}

      {kind === 'usecase' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <span>角色模式：</span>
            <label>
              <input
                type="radio"
                checked={inputs.usecaseRoleMode === 'single'}
                onChange={() => setInputs({ usecaseRoleMode: 'single' })}
              />{' '}
              单角色
            </label>
            <label>
              <input
                type="radio"
                checked={inputs.usecaseRoleMode === 'multi'}
                onChange={() => setInputs({ usecaseRoleMode: 'multi' })}
              />{' '}
              多角色
            </label>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <span>系统标题：</span>
            <input
              value={inputs.systemTitle}
              onChange={(e) => setInputs({ systemTitle: e.target.value })}
              style={{ flex: 1, padding: '5px 8px', border: '1px solid #d5d9de', borderRadius: 5, fontSize: 12 }}
            />
          </div>
          <textarea
            value={inputs.usecase}
            onChange={(e) => setInputs({ usecase: e.target.value })}
            placeholder={'多角色模式：第一层为角色，子层为用例\n管理员\n    登录系统\n    用户管理<i>\n\n单角色模式：直接写用例列表\n登录系统\n用户管理<i>'}
            style={{ ...textareaStyle, minHeight: 200 }}
          />
          <div style={{ fontSize: 12, color: '#888' }}>
            模板：
            {USECASE_TEMPLATES.map((t) => (
              <button
                key={t.name}
                style={{ ...btnGhost, marginLeft: 6 }}
                onClick={() => setInputs({ usecase: t.text, systemTitle: t.systemTitle })}
              >
                {t.name}
              </button>
            ))}
          </div>
        </>
      )}

      {kind === 'flowchart' && (
        <>
          <textarea
            value={inputs.flowchart}
            onChange={(e) => setInputs({ flowchart: e.target.value })}
            placeholder={'输入流程文本：\n开始登录\n输入账号和密码\n账号密码是否正确？\n    是-2\n        登录成功\n        进入首页\n    否-1\n        提示错误'}
            style={{ ...textareaStyle, minHeight: 240 }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btnGhost} onClick={() => setInputs({ flowchart: SAMPLE_FLOWCHART })}>
              加载示例
            </button>
            <button style={btnGhost} onClick={() => setInputs({ flowchart: '' })}>
              清空重画
            </button>
          </div>
        </>
      )}

      {(kind === 'dfdTop' || kind === 'dfd0' || kind === 'dfd1') && (
        <>
          <textarea
            value={dfdValue}
            onChange={(e) => setInputs(dfdPatch(e.target.value))}
            placeholder={
              kind === 'dfdTop'
                ? '系统：你的系统名称\n外部实体：管理员，用户\n数据流：\n  管理员 -> 系统：广告管理\n  系统 -> 管理员：分析报表'
                : kind === 'dfd0'
                  ? '外部实体：管理员，用户\n处理：1 广告投放；2 查看广告\n数据存储：D1 点击信息\n数据流：\n  管理员 -> 1 广告投放：广告管理\n  1 广告投放 -> D1 点击信息：广告信息'
                  : '父加工：1 广告投放\n外部实体：管理员，用户\n子加工：1.1 广告创建；1.2 广告审核；1.3 广告发布\n数据存储：D1 点击信息\n数据流：\n  1.1 广告创建 -> 1.2 广告审核：待审广告'
            }
            style={{ ...textareaStyle, minHeight: 280 }}
          />
          <div style={{ fontSize: 12, color: '#888', lineHeight: 1.6 }}>
            {kind === 'dfd1' ? (
              <>
                先写 <b>父加工：1 广告投放</b>，再用 <b>子加工：1.1 广告创建</b> 这种编号；
                只写 1/2 时会自动补成 1.1/1.2。数据流格式 <b>A -&gt; B：标签</b>。
              </>
            ) : (
              <>
                处理编号写 <b>1 广告投放</b>，数据存储写 <b>D1 点击信息</b>；
                数据流格式 <b>A -&gt; B：标签</b>，编号、名字或「编号 名字」都能识别。
              </>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btnGhost} onClick={() => setInputs(dfdPatch(dfdSample))}>
              加载示例
            </button>
            <button style={btnGhost} onClick={() => setInputs(dfdPatch(''))}>
              清空重画
            </button>
          </div>
        </>
      )}

      <button style={btnPrimary} onClick={onGenerate}>
        {`生成${
          kind === 'erTotal'
            ? 'E-R 总图'
            : kind === 'erSingle'
              ? '分 E-R 图'
              : kind === 'erd'
                ? 'ERD 图'
                : kind === 'structure'
                  ? '功能结构图'
                  : kind === 'usecase'
                    ? '用例图'
                    : kind === 'flowchart'
                      ? '业务流程图'
                      : kind === 'dfdTop'
                        ? '顶层数据流图'
                        : kind === 'dfd0'
                          ? '0 层数据流图'
                          : '1 层数据流图'
        }`}
      </button>
    </div>
  )
}

/** memo：拖拽节点时左侧输入区（含两个大文本域）不参与重渲染，避免掉帧 */
export default memo(InputPanelImpl)
