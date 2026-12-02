import { useEffect, useRef } from 'react'
import type { Node } from '../../types/diagram'

interface InlineEditorProps {
  node: Node
  scale: number
  /** 视口平移偏移（SVG transform 的 translate） */
  tx: number
  ty: number
  /** 正在编辑的字体（与画布上该节点的文字保持一致，论文线稿下也是宋体） */
  fontFamily: string
  fontSize: number
  onSave: (label: string) => void
  onCancel: () => void
}

/** 双击节点后的就地文本编辑（DOM 覆盖层，跟随 SVG 坐标 + 视口变换） */
export default function InlineEditor({ node, scale, tx, ty, fontFamily, fontSize, onSave, onCancel }: InlineEditorProps): JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  const handleKey = (e: React.KeyboardEvent): void => {
    e.stopPropagation()
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      onSave(ref.current?.value ?? '')
    } else if (e.key === 'Escape') {
      onCancel()
    }
  }

  return (
    <div
      style={{
        position: 'absolute',
        left: node.x * scale + tx,
        top: node.y * scale + ty,
        width: node.w * scale,
        height: node.h * scale,
        zIndex: 10
      }}
    >
      <textarea
        ref={ref}
        defaultValue={node.label}
        onKeyDown={handleKey}
        onBlur={() => onSave(ref.current?.value ?? '')}
        style={{
          width: '100%',
          height: '100%',
          resize: 'none',
          border: '2px solid #1a73e8',
          borderRadius: 4,
          padding: 4,
          fontSize,
          fontFamily,
          outline: 'none',
          boxSizing: 'border-box',
          textAlign: 'center',
          overflow: 'hidden'
        }}
      />
    </div>
  )
}
