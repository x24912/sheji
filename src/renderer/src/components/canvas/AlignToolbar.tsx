import type { AlignKind, DistributeKind } from '../../utils/align'

/**
 * 对齐 / 分布浮动工具条（P1）。
 *
 * 只在选中 2 个及以上节点时出现，贴着画布上沿居中 —— 与 WPS / Figma 的
 * "选中即出现格式条"是同一套肌肉记忆。放在画布内部而不是右侧参数面板：
 * 对齐是一次性的动作，不是需要反复调的参数，塞进面板会让人每次都要移动很远的鼠标。
 *
 * 之所以全部用纯 CSS 画图标、不引图标库：
 * 这个应用打包体积一直控制得很紧（v0.6 刚从 4.6MB 压到 897KB），
 * 为了 8 个图标引一整个图标库不划算。
 */

interface Props {
  /** 当前对齐依据的节点数（少于 2 时工具条不出现） */
  count: number
  /** 能否做分布（需要 ≥3 个节点） */
  canDistribute: boolean
  onAlign: (kind: AlignKind) => void
  onDistribute: (kind: DistributeKind) => void
}

const ALIGNS: Array<{ kind: AlignKind; label: string }> = [
  { kind: 'left', label: '左对齐' },
  { kind: 'hcenter', label: '水平居中' },
  { kind: 'right', label: '右对齐' },
  { kind: 'top', label: '顶对齐' },
  { kind: 'vcenter', label: '垂直居中' },
  { kind: 'bottom', label: '底对齐' }
]

const DISTRIBUTES: Array<{ kind: DistributeKind; label: string }> = [
  { kind: 'horizontal', label: '水平等距' },
  { kind: 'vertical', label: '垂直等距' }
]

/**
 * 用 div 拼出的示意图标。
 * 外层是"选区框"，内层两个小块表示被对齐的节点，位置由 kind 决定 ——
 * 这样每个图标的含义一眼可辨，不必依赖文字（工具条空间很紧）。
 */
function AlignIcon({ kind }: { kind: AlignKind }): JSX.Element {
  const bar = { position: 'absolute' as const, background: '#1a73e8', borderRadius: 1 }
  const blk = { position: 'absolute' as const, background: '#cbd5e1', borderRadius: 1, width: 8, height: 4 }
  return (
    <span style={{ position: 'relative', display: 'block', width: 16, height: 14 }}>
      {(kind === 'left' || kind === 'hcenter' || kind === 'right') && (
        <span
          style={{
            ...bar,
            top: 0,
            bottom: 0,
            width: 2,
            left: kind === 'left' ? 0 : kind === 'right' ? 14 : 7
          }}
        />
      )}
      {(kind === 'top' || kind === 'vcenter' || kind === 'bottom') && (
        <span
          style={{
            ...bar,
            left: 0,
            right: 0,
            height: 2,
            top: kind === 'top' ? 0 : kind === 'bottom' ? 12 : 6
          }}
        />
      )}
      {/* 两个长短不一的块：水平方向的对齐在纵轴上错开，垂直方向的在横轴上错开 */}
      {kind === 'left' && (
        <>
          <span style={{ ...blk, left: 2, top: 2 }} />
          <span style={{ ...blk, left: 2, top: 8, width: 11 }} />
        </>
      )}
      {kind === 'right' && (
        <>
          <span style={{ ...blk, right: 2, top: 2 }} />
          <span style={{ ...blk, right: 2, top: 8, width: 11 }} />
        </>
      )}
      {kind === 'hcenter' && (
        <>
          <span style={{ ...blk, left: 4, top: 2 }} />
          <span style={{ ...blk, left: 2, top: 8, width: 12 }} />
        </>
      )}
      {kind === 'top' && (
        <>
          <span style={{ ...blk, left: 1, top: 2, width: 5, height: 8 }} />
          <span style={{ ...blk, left: 9, top: 2, width: 5, height: 12 }} />
        </>
      )}
      {kind === 'bottom' && (
        <>
          <span style={{ ...blk, left: 1, bottom: 2, width: 5, height: 8 }} />
          <span style={{ ...blk, left: 9, bottom: 2, width: 5, height: 12 }} />
        </>
      )}
      {kind === 'vcenter' && (
        <>
          <span style={{ ...blk, left: 1, top: 4, width: 5, height: 4 }} />
          <span style={{ ...blk, left: 9, top: 2, width: 5, height: 10 }} />
        </>
      )}
    </span>
  )
}

function DistributeIcon({ kind }: { kind: DistributeKind }): JSX.Element {
  const blk = { position: 'absolute' as const, background: '#cbd5e1', borderRadius: 1 }
  const gap = { position: 'absolute' as const, background: '#e2e8f0' }
  if (kind === 'horizontal') {
    return (
      <span style={{ position: 'relative', display: 'block', width: 16, height: 14 }}>
        <span style={{ ...blk, left: 0, top: 2, width: 4, height: 10 }} />
        <span style={{ ...blk, left: 6, top: 2, width: 4, height: 10 }} />
        <span style={{ ...blk, left: 12, top: 2, width: 4, height: 10 }} />
        <span style={{ ...gap, left: 4, top: 6, width: 2, height: 2 }} />
        <span style={{ ...gap, left: 10, top: 6, width: 2, height: 2 }} />
      </span>
    )
  }
  return (
    <span style={{ position: 'relative', display: 'block', width: 16, height: 14 }}>
      <span style={{ ...blk, left: 2, top: 0, width: 10, height: 4 }} />
      <span style={{ ...blk, left: 2, top: 6, width: 10, height: 4 }} />
      <span style={{ ...blk, left: 2, top: 12, width: 10, height: 2 }} />
      <span style={{ ...gap, left: 6, top: 4, width: 2, height: 2 }} />
      <span style={{ ...gap, left: 6, top: 10, width: 2, height: 2 }} />
    </span>
  )
}

export default function AlignToolbar({ count, canDistribute, onAlign, onDistribute }: Props): JSX.Element | null {
  if (count < 2) return null
  return (
    <div style={barStyle} data-align-toolbar="true">
      {ALIGNS.map((a) => (
        <button key={a.kind} type="button" style={btnStyle} title={a.label} onClick={() => onAlign(a.kind)}>
          <AlignIcon kind={a.kind} />
        </button>
      ))}
      <span style={sepStyle} />
      {DISTRIBUTES.map((d) => (
        <button
          key={d.kind}
          type="button"
          style={canDistribute ? btnStyle : { ...btnStyle, opacity: 0.35, cursor: 'not-allowed' }}
          title={canDistribute ? d.label : `${d.label}（需要选中 3 个及以上）`}
          disabled={!canDistribute}
          onClick={() => onDistribute(d.kind)}
        >
          <DistributeIcon kind={d.kind} />
        </button>
      ))}
    </div>
  )
}

const barStyle: React.CSSProperties = {
  position: 'absolute',
  top: 12,
  left: '50%',
  transform: 'translateX(-50%)',
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  background: 'rgba(255,255,255,0.97)',
  border: '1px solid #dfe4ea',
  borderRadius: 8,
  boxShadow: '0 3px 12px rgba(15,23,42,0.12)',
  padding: 3,
  zIndex: 25
}

const btnStyle: React.CSSProperties = {
  width: 26,
  height: 24,
  border: 'none',
  borderRadius: 5,
  background: 'transparent',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center'
}

const sepStyle: React.CSSProperties = {
  width: 1,
  height: 18,
  background: '#e3e6ea',
  margin: '0 2px'
}
