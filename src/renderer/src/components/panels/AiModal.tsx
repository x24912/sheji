import { useState } from 'react'
import type { DiagramKind } from '../../types/diagram'
import type { Table } from '../../parsers/sqlParser'
import { chatComplete, extractJson, hasLlmKey, loadLlmSettings } from '../../llm/client'
import { buildFlowchartPrompt, buildRelationPrompt, buildStructurePrompt } from '../../llm/prompts'
import { relationJsonToText } from '../../llm/relationJson'

interface AiModalProps {
  kind: DiagramKind
  /** 关系补全模式需要表清单（来自最近一次 SQL 解析） */
  tables?: Table[]
  onResult: (text: string) => void
  onClose: () => void
}

type AiMode = 'structure' | 'flowchart' | 'relation'

function modeOf(kind: DiagramKind): AiMode {
  if (kind === 'flowchart') return 'flowchart'
  if (kind === 'structure' || kind === 'usecase') return 'structure'
  return 'relation'
}

/** AI 辅助：文字描述 → 缩进文本（结构图/流程图）或关系描述（E-R） */
export default function AiModal({ kind, tables = [], onResult, onClose }: AiModalProps): JSX.Element {
  const [desc, setDesc] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const mode = modeOf(kind)

  const generate = async (): Promise<void> => {
    if (!desc.trim()) return
    setLoading(true)
    setError('')
    try {
      const settings = loadLlmSettings()
      if (!settings.apiKey.trim()) {
        setError('请先在「设置」中配置 LLM API Key')
        return
      }
      if (mode === 'relation') {
        if (tables.length === 0) {
          setError('请先在上方粘贴建表 SQL 并点击一次「生成」，让程序识别出数据表')
          return
        }
        const text = await chatComplete(settings, buildRelationPrompt(tables, desc))
        const lines = relationJsonToText(extractJson(text))
        if (lines.length === 0) {
          setError('AI 没有返回可识别的关系，请换个说法或补充表名')
          return
        }
        onResult(lines.join('\n'))
        return
      }
      const messages = mode === 'flowchart' ? buildFlowchartPrompt(desc) : buildStructurePrompt(desc)
      const text = await chatComplete(settings, messages)
      onResult(text)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const title =
    mode === 'relation' ? 'AI 关系补全（自然语言 → 表间关系）' : `AI 生成${mode === 'flowchart' ? '流程文本' : '功能结构文本'}`
  const hint =
    mode === 'relation'
      ? '用一句话描述表之间的关系，例如「一个用户拥有多个订单，一个订单包含多个商品」，AI 会转成可编辑的关系描述。'
      : '用一段话描述你的系统功能/业务流程，AI 将转换为可编辑的缩进文本。'
  const placeholder =
    mode === 'relation'
      ? '例如：一个用户拥有多个订单；一个订单明细属于一个订单；用户可以拥有多个角色…'
      : mode === 'flowchart'
        ? '例如：用户登录流程，先输入账号密码，校验成功后进入首页，失败则提示错误并返回重新输入…'
        : '例如：在线购物系统包含用户管理、商品管理、订单管理三大模块，用户管理下有注册、登录、个人信息维护…'

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: 'rgba(0,0,0,0.3)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 200
      }}
      onPointerDown={onClose}
    >
      <div
        style={{ background: '#fff', borderRadius: 12, padding: 24, width: 520, boxShadow: '0 10px 40px rgba(0,0,0,0.25)' }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>{title}</h3>
        <p style={{ margin: '0 0 14px', fontSize: 12, color: '#888' }}>
          {hint}
          {!hasLlmKey() && ' 提示：尚未配置 API Key（点击右上角「设置」配置）。'}
        </p>
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder={placeholder}
          style={{
            width: '100%',
            minHeight: 140,
            border: '1px solid #d5d9de',
            borderRadius: 6,
            padding: 10,
            fontSize: 13,
            resize: 'vertical',
            boxSizing: 'border-box',
            lineHeight: 1.6
          }}
        />
        {error && <div style={{ marginTop: 8, fontSize: 12, color: '#d93025' }}>{error}</div>}
        <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={ghostBtn}>
            取消
          </button>
          <button
            onClick={() => void generate()}
            disabled={loading || !desc.trim()}
            style={{ ...ghostBtn, background: '#1a73e8', color: '#fff', border: 'none' }}
          >
            {loading ? '生成中…' : mode === 'relation' ? '生成并填入描述' : '生成并填入'}
          </button>
        </div>
      </div>
    </div>
  )
}

const ghostBtn: React.CSSProperties = {
  padding: '7px 16px',
  border: '1px solid #d5d9de',
  borderRadius: 6,
  background: '#fff',
  fontSize: 13
}
