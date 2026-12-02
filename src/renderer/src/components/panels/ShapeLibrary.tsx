import { memo } from 'react'
import type { NodeType } from '../../types/diagram'
import { useDiagramStore } from '../../store/useDiagramStore'
import { resolveStyle } from '../../theme/presets'
import { groupsForKind, type ShapeDef } from './shapeDefs'
import { FLOW_TEMPLATES, type FlowTemplate } from '../../generators/flowTemplates'

/**
 * 图形库面板（P1）。
 *
 * 交互约定（两条路都给，因为用户习惯不同）：
 *  · **点一下**：进入"待放置"状态，接着在画布上点一下即可落到那个位置；
 *  · **按住拖到画布**：直接放到松手处。
 *
 * 之所以不用原生 HTML5 拖放：整个画布已经为了修好节点拖拽而**主动拦截**了
 * 原生 dragstart（v0.7 的"五层防护"）。这里若用原生拖放，等于要和那套
 * 拦截逻辑打架。改用指针事件，与画布内部的手势走同一套模型，行为可预期。
 */

interface Props {
  kind: string
  /** 当前"待放置"的形状类型（点选后高亮） */
  picked: NodeType | null
  onPick: (def: ShapeDef | null) => void
  /** 指针按下并拖动到画布：由 Canvas 处理落点 */
  onDragStart: (def: ShapeDef, e: React.PointerEvent) => void
  /** P2：一键插入自研流程模板（登录 / 支付 / 审批） */
  onInsertTemplate?: (tpl: FlowTemplate) => void
}

/** 用当前外观风格在库里做个小预览，让库内和画布上"看着是同一个东西" */
function Preview({ def }: { def: ShapeDef }): JSX.Element {
  const style = useDiagramStore((s) => s.diagrams[s.activeKind].settings.style)
  const skin = resolveStyle(style)
  const t = skin.nodeTheme(def.type)
  const w = 54
  const h = 30
  const fill = t.fill === 'none' ? 'transparent' : t.fill
  const common = { fill, stroke: t.stroke, strokeWidth: skin.strokeWidth }
  const shape = (() => {
    switch (def.type) {
      case 'attribute':
      case 'usecase':
      case 'connector':
        return <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - 2} ry={h / 2 - 3} {...common} />
      case 'relation':
      case 'decision':
        return <polygon points={`${w / 2},1 ${w - 1},${h / 2} ${w / 2},${h - 1} 1,${h / 2}`} {...common} />
      case 'io':
        return <polygon points={`13,2 ${w - 2},2 ${w - 13},${h - 2} 2,${h - 2}`} {...common} />
      case 'exception':
        return <polygon points={`9,2 ${w - 2},2 ${w - 2},${h - 2} 2,${h - 2} 2,11`} {...common} />
      case 'preparation':
        return <polygon points={`9,2 ${w - 9},2 ${w - 2},${h / 2} ${w - 9},${h - 2} 9,${h - 2} 2,${h / 2}`} {...common} />
      case 'database':
        return (
          <g>
            <rect x={10} y={5} width={w - 20} height={h - 10} {...common} />
            <ellipse cx={w / 2} cy={5} rx={(w - 20) / 2} ry={4} {...common} />
          </g>
        )
      case 'document':
        return <path d={`M 6 3 L ${w - 6} 3 L ${w - 6} ${h - 9} Q ${w * 0.7} ${h + 1} ${w / 2} ${h - 9} Q ${w * 0.3} ${h - 19} 6 ${h - 9} Z`} {...common} />
      case 'manualInput':
        return <polygon points={`6,8 ${w - 6},2 ${w - 6},${h - 2} 6,${h - 2}`} {...common} />
      case 'subprocess':
        return (
          <g>
            <rect x={6} y={3} width={w - 12} height={h - 6} rx={4} {...common} />
            <line x1={12} y1={3} x2={12} y2={h - 3} stroke={t.stroke} strokeWidth={1} />
            <line x1={w - 12} y1={3} x2={w - 12} y2={h - 3} stroke={t.stroke} strokeWidth={1} />
          </g>
        )
      case 'dfdProcess':
        return (
          <g>
            <rect x={2} y={2} width={w - 4} height={h - 4} {...common} />
            <line x1={2} y1={10} x2={w - 2} y2={10} stroke={t.stroke} strokeWidth={1} />
          </g>
        )
      case 'dataStore':
        return (
          <g>
            <rect x={2} y={2} width={w - 4} height={h - 4} {...common} />
            <line x1={18} y1={2} x2={18} y2={h - 2} stroke={t.stroke} strokeWidth={1} />
          </g>
        )
      case 'start':
      case 'end':
        return <rect x={4} y={4} width={w - 8} height={h - 8} rx={(h - 8) / 2} {...common} />
      case 'role':
        return (
          <g stroke={t.stroke} strokeWidth={1.3} fill="none">
            <circle cx={w / 2} cy={9} r={5} />
            <line x1={w / 2} y1={14} x2={w / 2} y2={22} />
            <line x1={w / 2 - 7} y1={17} x2={w / 2 + 7} y2={17} />
            <line x1={w / 2} y1={22} x2={w / 2 - 6} y2={28} />
            <line x1={w / 2} y1={22} x2={w / 2 + 6} y2={28} />
          </g>
        )
      case 'system':
      case 'swimlane':
        return <rect x={2} y={2} width={w - 4} height={h - 4} rx={3} fill="transparent" stroke={t.stroke} strokeWidth={1.2} strokeDasharray="5 3" />
      case 'text':
      case 'annotation':
        return (
          <text x={w / 2} y={h / 2 + 4} textAnchor="middle" fontSize={11} fill={skin.text}>
            Aa
          </text>
        )
      default:
        return <rect x={6} y={4} width={w - 12} height={h - 8} rx={4} {...common} />
    }
  })()
  return (
    <svg width={w} height={h} style={{ display: 'block' }}>
      {shape}
    </svg>
  )
}

function ShapeLibraryImpl({ kind, picked, onPick, onDragStart, onInsertTemplate }: Props): JSX.Element {
  const groups = groupsForKind(kind)
  return (
    <div style={{ padding: '10px 12px 16px' }} data-shape-library="true">
      <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 8, lineHeight: 1.7 }}>
        点一下选中形状，再到画布上点一下放置；或直接拖到画布。
      </div>
      {/* P2：自研流程模板。只在流程图下给（其余图种插一份流程图进来没有意义） */}
      {kind === 'flowchart' && onInsertTemplate && (
        <div style={{ marginBottom: 12 }} data-template-section="true">
          <div style={groupTitleStyle}>流程模板（一键插入）</div>
          <div style={{ display: 'grid', gap: 6 }}>
            {FLOW_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                data-template-id={tpl.id}
                title={tpl.description}
                onClick={() => onInsertTemplate(tpl)}
                style={{
                  textAlign: 'left',
                  padding: '7px 9px',
                  border: '1px solid #e3e6ea',
                  borderRadius: 7,
                  background: '#fff',
                  cursor: 'pointer'
                }}
              >
                <span style={{ fontSize: 12.5, color: '#334155', fontWeight: 600 }}>{tpl.name}</span>
                <span style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                  {tpl.description}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.title} style={{ marginBottom: 12 }}>
          <div style={groupTitleStyle}>{g.title}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            {g.items.map((def) => {
              const active = picked === def.type
              return (
                <button
                  key={def.type}
                  type="button"
                  data-shape-type={def.type}
                  title={`${def.label}${active ? '（已选中，去画布上点一下放置）' : ''}`}
                  onClick={() => onPick(active ? null : def)}
                  onPointerDown={(e) => {
                    // 左键按下即准备拖出；点选走 onClick（松手且没移动时会触发）
                    if (e.button === 0) onDragStart(def, e)
                  }}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 2,
                    padding: '6px 2px 4px',
                    border: active ? '1.5px solid #1a73e8' : '1px solid #e3e6ea',
                    borderRadius: 7,
                    background: active ? '#eef4ff' : '#fff',
                    cursor: 'grab',
                    touchAction: 'none'
                  }}
                >
                  <Preview def={def} />
                  <span style={{ fontSize: 10.5, color: active ? '#1a73e8' : '#64748b', whiteSpace: 'nowrap' }}>
                    {def.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

const groupTitleStyle: React.CSSProperties = {
  fontSize: 11.5,
  fontWeight: 600,
  color: '#475569',
  margin: '0 0 6px 2px'
}

/** memo：拖拽节点时左侧面板不该重渲染 */
export default memo(ShapeLibraryImpl)
