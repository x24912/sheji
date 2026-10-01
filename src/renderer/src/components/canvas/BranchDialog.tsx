import { useState } from 'react'

interface BranchDialogProps {
  nodeLabel: string
  onConfirm: (branch: string) => void
  onCancel: () => void
}

/** 判断节点连线时的分支选择弹窗（对齐毕设云：是/否/自定义文字） */
export default function BranchDialog({ nodeLabel, onConfirm, onCancel }: BranchDialogProps): JSX.Element {
  const [custom, setCustom] = useState('')

  const choose = (branch: string): void => onConfirm(branch)

  return (
    <div
      data-branch-dialog="true"
      style={{
        position: 'absolute',
        inset: 0,
        background: 'rgba(0,0,0,0.25)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100
      }}
      onPointerDown={(e) => {
        e.stopPropagation()
        onCancel()
      }}
    >
      <div
        style={{
          background: '#fff',
          borderRadius: 10,
          padding: 20,
          minWidth: 320,
          boxShadow: '0 8px 30px rgba(0,0,0,0.2)'
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>选择判断分支</h3>
        <p style={{ margin: '0 0 16px', color: '#666', fontSize: 13 }}>
          连线来自判断节点「{nodeLabel}」，请选择这条线的分支结果。
        </p>
        <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
          <button onClick={() => choose('是')} style={btnStyle}>
            是
          </button>
          <button onClick={() => choose('否')} style={btnStyle}>
            否
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="自定义分支文字（如：通过 / 驳回 / 异常）"
            style={{
              flex: 1,
              padding: '6px 10px',
              border: '1px solid #ccc',
              borderRadius: 6,
              fontSize: 13
            }}
          />
          <button
            onClick={() => custom.trim() && choose(custom.trim())}
            style={{ ...btnStyle, background: '#1a73e8', color: '#fff' }}
          >
            确定
          </button>
        </div>
      </div>
    </div>
  )
}

const btnStyle: React.CSSProperties = {
  flex: 1,
  padding: '8px 0',
  border: '1px solid #ccc',
  borderRadius: 6,
  background: '#f7f8fa',
  fontSize: 14
}
