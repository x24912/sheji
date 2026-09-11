import { memo, type CSSProperties } from 'react'
import type { DiagramSettings, Node } from '../../types/diagram'
import {
  FK_CHIP,
  MUTED_TEXT_COLOR,
  NODE_TEXT_COLOR,
  PK_CHIP,
  SELECT_COLOR,
  SHADOW_FILTER_ID,
  TABLE_ZEBRA,
  cornerRadius,
  nodeTheme,
  useShadow
} from '../../theme/theme'
import { wrapTextByWidth } from '../../utils/text'

interface ShapeProps {
  node: Node
  settings: DiagramSettings
  selected: boolean
  editing: boolean
}

/** 统一的字体样式（画布与导出保持同一套视觉） */
function fontStyle(settings: DiagramSettings, size = settings.fontSize): CSSProperties {
  return {
    fontFamily: settings.fontFamily === 'default' ? undefined : settings.fontFamily,
    fontSize: size,
    fontWeight: settings.bold === 'bolder' ? 700 : settings.bold === 'bold' ? 600 : 400,
    fill: NODE_TEXT_COLOR,
    userSelect: 'none',
    pointerEvents: 'none'
  }
}

function TextInShape({
  node,
  settings,
  size
}: {
  node: Node
  settings: DiagramSettings
  size: number
}): JSX.Element {
  const lines = wrapTextByWidth(node.label, node.w - 16, size)
  const lineH = size * 1.25
  const startY = node.y + node.h / 2 - ((lines.length - 1) * lineH) / 2 + size * 0.35
  const underline = settings.pkUnderline && node.type === 'attribute' && node.data?.pk === true
  return (
    <>
      {lines.map((line, i) => (
        <text
          key={i}
          x={node.x + node.w / 2}
          y={startY + i * lineH}
          textAnchor="middle"
          style={fontStyle(settings, size)}
          textDecoration={underline ? 'underline' : undefined}
        >
          {line}
        </text>
      ))}
    </>
  )
}

function NodeShapeImpl(props: ShapeProps): JSX.Element {
  const { node, settings, selected, editing } = props
  const { x, y, w, h } = node
  const theme = nodeTheme(node.type)
  const stroke = selected ? SELECT_COLOR : theme.stroke
  const strokeW = selected ? 2 : 1.3
  const shadow = useShadow(node.type)
  const common = {
    fill: theme.fill,
    stroke,
    strokeWidth: strokeW,
    strokeLinejoin: 'round' as const,
    filter: shadow ? `url(#${SHADOW_FILTER_ID})` : undefined,
    style: { cursor: 'move' }
  }
  /** 选中光晕：比单纯变细线更醒目，且不同形状各用各的轮廓 */
  const halo = selected ? (
    node.type === 'attribute' || node.type === 'usecase' ? (
      <ellipse
        cx={x + w / 2}
        cy={y + h / 2}
        rx={w / 2 + 4}
        ry={h / 2 + 4}
        fill="none"
        stroke={SELECT_COLOR}
        strokeOpacity={0.25}
        strokeWidth={5}
        pointerEvents="none"
      />
    ) : (
      <rect
        x={x - 3}
        y={y - 3}
        width={w + 6}
        height={h + 6}
        rx={cornerRadius(node.type) + 2}
        fill="none"
        stroke={SELECT_COLOR}
        strokeOpacity={0.25}
        strokeWidth={5}
        pointerEvents="none"
      />
    )
  ) : null

  const shape = (() => {
    switch (node.type) {
      case 'entity':
      case 'process':
        return (
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            rx={cornerRadius(node.type)}
            {...common}
          />
        )
      case 'table': {
        // ERD 表格：圆角卡片 + 渐变表头 + 斑马纹字段行 + PK/FK 小标签
        const fields = (node.data?.fields ?? []) as Array<{ name: string; type: string; pk: boolean; fk: boolean }>
        const headerH = 28
        const showType = settings.showFieldType
        const showMark = settings.showIndexMark
        const chipW = 26
        const chipH = Math.max(14, Math.min(18, settings.rowH - 6))
        const gradId = `tbl-head-${node.id}`
          const fieldFont = settings.fontFamily === 'default' ? undefined : settings.fontFamily
        return (
          <g>
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor={theme.accent} />
                <stop offset="100%" stopColor={theme.accentTo} />
              </linearGradient>
            </defs>
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={8}
              fill="#ffffff"
              stroke={stroke}
              strokeWidth={strokeW}
              filter={shadow ? `url(#${SHADOW_FILTER_ID})` : undefined}
            />
            {/* 字段行斑马纹 */}
            {fields.map((_, i) =>
              i % 2 === 1 ? (
                <rect key={i} x={x + 1} y={y + headerH + i * settings.rowH} width={w - 2} height={settings.rowH} fill={TABLE_ZEBRA} />
              ) : null
            )}
            <path
              d={`M ${x} ${y + 8} Q ${x} ${y} ${x + 8} ${y} L ${x + w - 8} ${y} Q ${x + w} ${y} ${x + w} ${y + 8} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z`}
              fill={`url(#${gradId})`}
            />
            <text x={x + 10} y={y + 19} fontSize={settings.fontSize} fontWeight={600} fill="#ffffff" fontFamily={fieldFont} style={{ pointerEvents: 'none' }}>
              {node.label}
            </text>
            {fields.map((f, i) => {
              const fy = y + headerH + i * settings.rowH
              const cy = fy + settings.rowH / 2
              return (
                <g key={i}>
                  <line x1={x} y1={fy} x2={x + w} y2={fy} stroke="#eef1f6" strokeWidth={0.8} />
                  <text
                    x={x + 10}
                    y={cy + settings.fontSize * 0.35}
                    fontSize={settings.fontSize - 1}
                    fill={NODE_TEXT_COLOR}
                      fontFamily={fieldFont}
                    textDecoration={settings.pkUnderline && f.pk ? 'underline' : undefined}
                    style={{ pointerEvents: 'none' }}
                  >
                    {f.name}
                  </text>
                  {showType && (
                    <text
                      x={x + w - 10 - (showMark && (f.pk || f.fk) ? chipW + 8 : 0)}
                      y={cy + (settings.fontSize - 2) * 0.35}
                      textAnchor="end"
                      fontSize={settings.fontSize - 2}
                      fill={MUTED_TEXT_COLOR}
                        fontFamily={fieldFont}
                      style={{ pointerEvents: 'none' }}
                    >
                      {f.type}
                    </text>
                  )}
                  {showMark && (f.pk || f.fk) && (
                    <g>
                      <rect
                        x={x + w - 10 - chipW}
                        y={cy - chipH / 2}
                        width={chipW}
                        height={chipH}
                        rx={chipH / 2}
                        fill={f.pk ? PK_CHIP.fill : FK_CHIP.fill}
                      />
                      <text
                        x={x + w - 10 - chipW / 2}
                        y={cy + 3}
                        textAnchor="middle"
                        fontSize={settings.fontSize - 3}
                        fontWeight={700}
                        fill={f.pk ? PK_CHIP.text : FK_CHIP.text}
                        style={{ pointerEvents: 'none' }}
                      >
                        {f.pk ? 'PK' : 'FK'}
                      </text>
                    </g>
                  )}
                </g>
              )
            })}
          </g>
        )
      }
      case 'start':
      case 'end':
        return <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) / 2} {...common} />
      case 'attribute':
      case 'usecase':
        return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...common} />
      case 'relation':
      case 'decision':
        return (
          <polygon
            points={`${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`}
            {...common}
          />
        )
      case 'io':
        // 平行四边形
        return (
          <polygon
            points={`${x + Math.min(w * 0.2, 16)},${y} ${x + w},${y} ${x + w - Math.min(w * 0.2, 16)},${y + h} ${x},${y + h}`}
            {...common}
          />
        )
      case 'exception':
        // 五边形：左上角切角
        return (
          <polygon
            points={`${x + Math.min(w * 0.15, 12)},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h} ${x},${y + Math.min(h * 0.3, 18)}`}
            {...common}
          />
        )
      case 'role': {
        // 标准 UML 小人：头 + 躯干 + 双臂 + 双腿
        const cx = x + w / 2
        const headR = Math.min(w, h) * 0.16
        const headCy = y + headR + 2
        const bodyTop = headCy + headR + 2
        const bodyBottom = y + h * 0.62
        const armY = y + h * 0.42
        const lineStyle = {
          fill: 'none',
          stroke,
          strokeWidth: strokeW,
          strokeLinecap: 'round' as const,
          strokeLinejoin: 'round' as const
        }
        return (
          <g>
            <circle cx={cx} cy={headCy} r={headR} fill={theme.fill} stroke={stroke} strokeWidth={strokeW} />
            <line x1={cx} y1={bodyTop} x2={cx} y2={bodyBottom} {...lineStyle} />
            <line x1={x + w * 0.2} y1={armY} x2={x + w * 0.8} y2={armY} {...lineStyle} />
            <line x1={cx} y1={bodyBottom} x2={x + w * 0.24} y2={y + h} {...lineStyle} />
            <line x1={cx} y1={bodyBottom} x2={x + w * 0.76} y2={y + h} {...lineStyle} />
          </g>
        )
      }
      case 'system':
        return (
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            rx={cornerRadius('system')}
            fill="rgba(248,250,252,0.65)"
            stroke={stroke}
            strokeWidth={strokeW}
            strokeDasharray="7 5"
          />
        )
      case 'text':
        return null
      default:
        return <rect x={x} y={y} width={w} height={h} rx={cornerRadius(node.type)} {...common} />
    }
  })()

  const text = (() => {
    switch (node.type) {
      case 'role':
        // 角色名在图形下方
        return (
          <text x={x + w / 2} y={y + h + 14} textAnchor="middle" style={fontStyle(settings)}>
            {node.label}
          </text>
        )
      case 'system':
        return (
          <text x={x + 12} y={y + 18} style={{ ...fontStyle(settings, settings.fontSize + 2), fontWeight: 600 }}>
            {node.label}
          </text>
        )
      case 'text':
        return (
          <text x={x} y={y + 14} textAnchor="start" style={fontStyle(settings)}>
            {node.label}
          </text>
        )
      case 'table':
        // 表格文字已在 shape 内渲染
        return null
      case 'attribute':
        // 属性（字段名）字号小一号，避免拥挤
        return <TextInShape node={node} settings={settings} size={settings.fontSize - 1} />
      default:
        return <TextInShape node={node} settings={settings} size={settings.fontSize} />
    }
  })()

  return (
    <g data-node-id={node.id} className={`node ${selected ? 'selected' : ''} ${editing ? 'editing' : ''}`}>
      {halo}
      {shape}
      {text}
    </g>
  )
}

/** memo：拖动时只有被移动的节点重渲染，避免整图卡顿 */
export default memo(NodeShapeImpl)
