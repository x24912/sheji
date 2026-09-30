import { useEffect, useRef, useState } from 'react'

/**
 * 画布右键菜单（P1）。
 *
 * 右键在绘图工具里是最高频的入口，所以这里的取舍是"**把最常用的放第一屏**"：
 * 选中节点时给编辑文字/复制/删除/层级/组合/锁定；点在空白处时给粘贴与新建。
 * 旧版只有「编辑文字 / 删除节点」两项，这一版把 P1 新增的能力都接进来了。
 *
 * 菜单项列表由调用方按上下文生成，本组件只负责定位、关闭行为与键盘可达性 ——
 * 这样"哪些操作在什么情况下可用"的逻辑留在 Canvas 一处，不会分裂成两份判断。
 */

export interface MenuAction {
  /** 稳定标识，供自动化测试与快捷键复用 */
  id: string
  label: string
  /** 不为空时在右侧显示 */
  shortcut?: string
  disabled?: boolean
  /** 危险操作（删除）用红色 */
  danger?: boolean
  /** 分隔线：在这一项之前画一条横线 */
  dividerBefore?: boolean
  onPick: () => void
}

interface Props {
  x: number
  y: number
  items: MenuAction[]
  onClose: () => void
}

export default function ContextMenu({ x, y, items, onClose }: Props): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  /**
   * 贴边翻转：菜单默认在光标右下角弹出，若会超出窗口就翻到另一侧。
   * 不这样做的话，在画布右下角右键会得到一个被裁掉一半的菜单，
   * 用户根本点不到最后几项。
   */
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const left = x + r.width > window.innerWidth ? Math.max(4, x - r.width) : x
    const top = y + r.height > window.innerHeight ? Math.max(4, y - r.height) : y
    setPos({ left, top })
  }, [x, y])

  // Esc 关闭：与画布其它 Esc 行为一致（先收浮层，再取消选择）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <>
      {/* 透明遮罩：点任意处关闭。也顺带吃掉这次点击，避免它穿透到画布上改选区 */}
      <div
        style={{ position: 'fixed', inset: 0, zIndex: 40 }}
        onPointerDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault()
          onClose()
        }}
      />
      <div ref={ref} data-context-menu="true" style={{ ...menuStyle, left: pos.left, top: pos.top }}>
        {items.map((it) => (
          <div key={it.id}>
            {it.dividerBefore && <div style={dividerStyle} />}
            <button
              type="button"
              data-menu-item={it.id}
              disabled={it.disabled}
              style={{
                ...itemStyle,
                color: it.disabled ? '#b6bcc4' : it.danger ? '#d93025' : '#334155',
                cursor: it.disabled ? 'not-allowed' : 'pointer'
              }}
              onClick={() => {
                if (it.disabled) return
                it.onPick()
                onClose()
              }}
            >
              <span>{it.label}</span>
              {it.shortcut && <span style={shortcutStyle}>{it.shortcut}</span>}
            </button>
          </div>
        ))}
      </div>
    </>
  )
}

const menuStyle: React.CSSProperties = {
  position: 'fixed',
  zIndex: 41,
  background: '#fff',
  border: '1px solid #d5d9de',
  borderRadius: 7,
  boxShadow: '0 6px 20px rgba(15,23,42,0.16)',
  padding: 4,
  minWidth: 168
}

const itemStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 18,
  width: '100%',
  textAlign: 'left',
  padding: '6px 10px',
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  fontSize: 13
}

const shortcutStyle: React.CSSProperties = {
  fontSize: 11,
  color: '#94a3b8'
}

const dividerStyle: React.CSSProperties = {
  height: 1,
  background: '#eef1f6',
  margin: '4px 6px'
}
