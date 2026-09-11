import { useState } from 'react'
import { chatComplete, loadLlmSettings, saveLlmSettings, type LlmSettings } from '../../llm/client'

interface SettingsModalProps {
  onClose: () => void
}

export default function SettingsModal({ onClose }: SettingsModalProps): JSX.Element {
  const [settings, setSettings] = useState<LlmSettings>(loadLlmSettings)
  const [testing, setTesting] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const test = async (): Promise<void> => {
    setTesting(true)
    setMsg(null)
    try {
      await chatComplete(settings, [
        { role: 'user', content: '请回复"连接成功"四个字' }
      ])
      setMsg({ ok: true, text: '连接成功 ✓' })
    } catch (e) {
      setMsg({ ok: false, text: `连接失败：${(e as Error).message}` })
    } finally {
      setTesting(false)
    }
  }

  const save = (): void => {
    saveLlmSettings(settings)
    onClose()
  }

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
        style={{ background: '#fff', borderRadius: 12, padding: 24, width: 460, boxShadow: '0 10px 40px rgba(0,0,0,0.25)' }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <h3 style={{ margin: '0 0 4px', fontSize: 17 }}>LLM 设置（可选增强）</h3>
        <p style={{ margin: '0 0 18px', fontSize: 12, color: '#888' }}>
          用于：关系描述补全、整段文字生成功能结构图/流程图。不配置也不影响 SQL→E-R 等离线功能。
        </p>

        <label style={labelStyle}>API 地址（Base URL）</label>
        <input
          value={settings.baseUrl}
          onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })}
          placeholder="https://api.deepseek.com"
          style={inputStyle}
        />

        <label style={labelStyle}>API Key</label>
        <input
          value={settings.apiKey}
          onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })}
          placeholder="sk-..."
          type="password"
          style={inputStyle}
        />

        <label style={labelStyle}>模型</label>
        <input
          value={settings.model}
          onChange={(e) => setSettings({ ...settings, model: e.target.value })}
          placeholder="deepseek-chat"
          style={inputStyle}
        />

        {msg && (
          <div style={{ marginTop: 10, fontSize: 12, color: msg.ok ? '#188038' : '#d93025' }}>{msg.text}</div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 20, justifyContent: 'flex-end' }}>
          <button onClick={() => void test()} disabled={testing} style={ghostBtn}>
            {testing ? '测试中…' : '测试连接'}
          </button>
          <button onClick={onClose} style={ghostBtn}>
            取消
          </button>
          <button onClick={save} style={{ ...ghostBtn, background: '#1a73e8', color: '#fff', border: 'none' }}>
            保存
          </button>
        </div>
      </div>
    </div>
  )
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 12,
  color: '#555',
  margin: '10px 0 4px'
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '7px 10px',
  border: '1px solid #d5d9de',
  borderRadius: 6,
  fontSize: 13,
  boxSizing: 'border-box'
}

const ghostBtn: React.CSSProperties = {
  padding: '7px 16px',
  border: '1px solid #d5d9de',
  borderRadius: 6,
  background: '#fff',
  fontSize: 13
}
