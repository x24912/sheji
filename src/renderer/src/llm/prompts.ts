import type { ChatMessage } from './client'
import type { Table } from '../parsers/sqlParser'

/** 增强①：关系描述补全 → JSON 关系列表 */
export function buildRelationPrompt(tables: Table[], desc: string): ChatMessage[] {
  const tableList = tables.map((t) => `${t.name}${t.comment ? `（${t.comment}）` : ''}`).join('、')
  return [
    {
      role: 'system',
      content:
        '你是数据库建模助手。根据给出的表清单和自然语言关系描述，输出 JSON 数组，' +
        '每项格式 {"from":"表名","to":"表名","cardinality":"1:1|1:N|N:M","label":"联系名(可省略)"}。' +
        '只输出 JSON，不要任何解释。'
    },
    {
      role: 'user',
      content: `表清单：${tableList}\n关系描述：${desc}\n请输出 JSON 数组：`
    }
  ]
}

/** 增强②：功能描述 → 缩进文本（功能结构图） */
export function buildStructurePrompt(desc: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是系统功能结构设计助手。根据用户的功能描述，输出层级缩进文本（每级用 4 个空格缩进），' +
        '层级不超过 4 层，节点名简洁（4-10 字），第一层为系统名称。只输出缩进文本，不要任何解释或围栏。'
    },
    { role: 'user', content: `功能描述：${desc}\n请输出缩进文本：` }
  ]
}

/** 增强③：流程描述 → 流程图缩进文本（含 是/否 分支） */
export function buildFlowchartPrompt(desc: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是业务流程设计助手。根据用户的流程描述，输出缩进文本流程图：' +
        '第一行以"开始"开头；判断行以"？"结尾；判断行下面用 4 空格缩进写"是-1"和"否-1"两个分支行，' +
        '分支行下面再缩进 4 空格写该分支的步骤；最后以"结束"结尾。只输出缩进文本，不要任何解释或围栏。'
    },
    { role: 'user', content: `流程描述：${desc}\n请输出流程图缩进文本：` }
  ]
}
