import { memo } from 'react'
import { useDiagramStore } from '../../store/useDiagramStore'
import type { Density, DiagramSettings, FontFamilyKey, StyleId } from '../../types/diagram'
import { FONT_FAMILIES } from '../../types/diagram'
import { STYLE_IDS, resolveStyle } from '../../theme/presets'

const FONT_OPTIONS: Array<{ key: FontFamilyKey; label: string }> = [
  { key: 'default', label: '默认字体' },
  { key: 'songti', label: '宋体' },
  { key: 'heiti', label: '黑体' },
  { key: 'yahei', label: '微软雅黑' },
  { key: 'kaiti', label: '楷体' },
  { key: 'fangsong', label: '仿宋' },
  { key: 'dengxian', label: '等线' }
]

function Section({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <div style={{ borderBottom: '1px solid #eef0f2', padding: '10px 12px' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: '#666', marginBottom: 8 }}>{title}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>{children}</div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <span style={{ fontSize: 12, color: '#444' }}>{label}</span>
      {children}
    </div>
  )
}

function NumInput({
  value,
  onChange,
  min = 10,
  max = 400
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
}): JSX.Element {
  return (
    <input
      type="number"
      value={value}
      min={min}
      max={max}
      onChange={(e) => {
        const v = Number(e.target.value)
        if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)))
      }}
      style={numStyle}
    />
  )
}

/** 开关。`name` 会落到 data-setting 上，供自动化脚本按名字稳定开关（与 data-shape-type 同一约定） */
function Toggle({
  value,
  onChange,
  name
}: {
  value: boolean
  onChange: (v: boolean) => void
  name?: string
}): JSX.Element {
  return (
    <input
      type="checkbox"
      checked={value}
      data-setting={name}
      onChange={(e) => onChange(e.target.checked)}
      style={{ width: 16, height: 16, cursor: 'pointer' }}
    />
  )
}

const numStyle: React.CSSProperties = {
  width: 62,
  padding: '3px 6px',
  border: '1px solid #d5d9de',
  borderRadius: 5,
  fontSize: 12,
  textAlign: 'right'
}

const selectStyle: React.CSSProperties = {
  padding: '3px 6px',
  border: '1px solid #d5d9de',
  borderRadius: 5,
  fontSize: 12,
  background: '#fff'
}

export interface SettingsPanelProps {
  /** 参数改动后重新生成当前图，把新参数真正套用到已生成的图形上 */
  onApply?: () => void
}

function SettingsPanelImpl({ onApply }: SettingsPanelProps): JSX.Element {
  const diagram = useDiagramStore((s) => s.diagrams[s.activeKind])
  const update = useDiagramStore((s) => s.updateSettings)
  const applyStyle = useDiagramStore((s) => s.applyStyle)
  const s: DiagramSettings = diagram.settings
  const kind = diagram.kind

  const styleBtn = (id: StyleId): JSX.Element => {
    const active = s.style === id
    return (
      <button
        type="button"
        data-style={id}
        onClick={() => applyStyle(id)}
        title={id === 'paper' ? '论文线稿：纯黑 1px 线、白底、无投影、宋体，适合黑白打印' : '现代彩色：低饱和填充 + 柔和投影'}
        style={{
          flex: 1,
          padding: '5px 0',
          fontSize: 12,
          border: active ? '1.5px solid #1a73e8' : '1px solid #d5d9de',
          borderRadius: 5,
          background: active ? '#eef4ff' : '#fff',
          color: active ? '#1a73e8' : '#333'
        }}
      >
        {resolveStyle(id).name}
      </button>
    )
  }

  const densityBtn = (d: Density, label: string): JSX.Element => (
    <button
      onClick={() => update({ density: d })}
      style={{
        flex: 1,
        padding: '4px 0',
        fontSize: 12,
        border: '1px solid #d5d9de',
        borderRadius: 5,
        background: s.density === d ? '#1a73e8' : '#fff',
        color: s.density === d ? '#fff' : '#333'
      }}
    >
      {label}
    </button>
  )

  return (
    <div style={{ background: '#fff', height: '100%', overflowY: 'auto' }}>
      {onApply && (
        <div style={{ padding: '10px 12px', borderBottom: '1px solid #eef0f2', background: '#f7f9fc' }}>
          <button
            onClick={onApply}
            style={{
              width: '100%',
              padding: '7px 0',
              border: 'none',
              borderRadius: 6,
              background: '#1a73e8',
              color: '#fff',
              fontSize: 13,
              cursor: 'pointer'
            }}
          >
            应用参数（重新生成）
          </button>
          <div style={{ marginTop: 6, fontSize: 11, color: '#8a9099', lineHeight: 1.5 }}>
            尺寸 / 间距 / 方向等布局参数需要重新生成才会套用；字号/字体/加粗会立即反映在画布上。
          </div>
        </div>
      )}
      <Section title="外观风格">
        <div style={{ display: 'flex', gap: 6 }} data-style-group="true">
          {STYLE_IDS.map((id) => styleBtn(id))}
        </div>
        <button
          type="button"
          data-style-apply-all="true"
          onClick={() => applyStyle(s.style, true)}
          style={{
            width: '100%',
            padding: '5px 0',
            fontSize: 12,
            border: '1px solid #d5d9de',
            borderRadius: 5,
            background: '#fff',
            color: '#333'
          }}
        >
          应用到全部图
        </button>
        <div style={{ fontSize: 11, color: '#8a9099', lineHeight: 1.5 }}>
          切换立即生效（不改位置、不需重新生成）；论文线稿会自动套用宋体 12，导出与画布同色。
        </div>
      </Section>

      <Section title="文字样式">
        <Row label="字体">
          <select
            value={s.fontFamily}
            onChange={(e) => update({ fontFamily: e.target.value as FontFamilyKey })}
            style={{ ...selectStyle, fontFamily: FONT_FAMILIES[s.fontFamily] }}
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="文字大小">
          <NumInput value={s.fontSize} onChange={(v) => update({ fontSize: v })} min={8} max={40} />
        </Row>
        <Row label="文字粗细">
          <select
            value={s.bold}
            onChange={(e) => update({ bold: e.target.value as DiagramSettings['bold'] })}
            style={selectStyle}
          >
            <option value="normal">正常</option>
            <option value="bold">粗体</option>
            <option value="bolder">更粗</option>
          </select>
        </Row>
      </Section>

      {(kind === 'erTotal' || kind === 'erSingle') && (
        <>
          <Section title="实体样式">
            <Row label="矩形宽度">
              <NumInput value={s.entityW} onChange={(v) => update({ entityW: v })} min={50} max={240} />
            </Row>
            <Row label="矩形高度">
              <NumInput value={s.entityH} onChange={(v) => update({ entityH: v })} min={30} max={160} />
            </Row>
          </Section>
          <Section title="属性样式">
            <Row label="椭圆宽度">
              <NumInput value={s.attrW} onChange={(v) => update({ attrW: v })} min={40} max={200} />
            </Row>
            <Row label="椭圆高度">
              <NumInput value={s.attrH} onChange={(v) => update({ attrH: v })} min={24} max={120} />
            </Row>
            <Row label="连线长度">
              <NumInput value={s.edgeLen} onChange={(v) => update({ edgeLen: v })} min={40} max={400} />
            </Row>
          </Section>
        </>
      )}

      {kind === 'erTotal' && (
        <Section title="快捷操作">
          <Row label="主键加下划线">
            <Toggle value={s.pkUnderline} onChange={(v) => update({ pkUnderline: v })} />
          </Row>
          <Row label="显示椭圆字段">
            <Toggle value={s.showAttributes} onChange={(v) => update({ showAttributes: v })} />
          </Row>
        </Section>
      )}

      {kind === 'erSingle' && (
        <Section title="快捷操作">
          <Row label="主键加下划线">
            <Toggle value={s.pkUnderline} onChange={(v) => update({ pkUnderline: v })} />
          </Row>
        </Section>
      )}

      {kind === 'erd' && (
        <>
          <Section title="布局设置">
            <Row label="布局方向">
              <select
                value={s.erdDirection}
                onChange={(e) => update({ erdDirection: e.target.value as 'lr' | 'tb' })}
                style={selectStyle}
              >
                <option value="lr">从左到右</option>
                <option value="tb">从上到下</option>
              </select>
            </Row>
            <Row label="列间距">
              <NumInput value={s.colGap} onChange={(v) => update({ colGap: v })} min={40} max={400} />
            </Row>
            <Row label="行间距">
              <NumInput value={s.rowGap} onChange={(v) => update({ rowGap: v })} min={40} max={400} />
            </Row>
          </Section>
          <Section title="表格样式">
            <Row label="最小表宽">
              <NumInput value={s.tableMinW} onChange={(v) => update({ tableMinW: v })} min={100} max={400} />
            </Row>
            <Row label="字段行高">
              <NumInput value={s.rowH} onChange={(v) => update({ rowH: v })} min={14} max={60} />
            </Row>
          </Section>
          <Section title="显示内容">
            <Row label="显示字段类型">
              <Toggle value={s.showFieldType} onChange={(v) => update({ showFieldType: v })} />
            </Row>
            <Row label="显示索引标记">
              <Toggle value={s.showIndexMark} onChange={(v) => update({ showIndexMark: v })} />
            </Row>
            <Row label="自动推断外键">
              <Toggle value={s.autoInferFk} onChange={(v) => update({ autoInferFk: v })} />
            </Row>
          </Section>
        </>
      )}

      {kind === 'structure' && (
        <>
          <Section title="布局方向">
            <Row label="方向">
              <select
                value={s.treeDirection}
                onChange={(e) => update({ treeDirection: e.target.value as 'tb' | 'lr' })}
                style={selectStyle}
              >
                <option value="tb">竖向（上→下）</option>
                <option value="lr">横向（左→右）</option>
              </select>
            </Row>
            <Row label="节点间距">
              <NumInput value={s.nodeGap} onChange={(v) => update({ nodeGap: v })} min={10} max={200} />
            </Row>
            <Row label="层级间距">
              <NumInput value={s.levelGap} onChange={(v) => update({ levelGap: v })} min={40} max={400} />
            </Row>
          </Section>
        </>
      )}

      {kind === 'usecase' && (
        <Section title="图形尺寸">
          <Row label="角色宽度">
            <NumInput value={s.roleW} onChange={(v) => update({ roleW: v })} min={50} max={160} />
          </Row>
          <Row label="角色高度">
            <NumInput value={s.roleH} onChange={(v) => update({ roleH: v })} min={50} max={160} />
          </Row>
          <Row label="用例宽度">
            <NumInput value={s.usecaseW} onChange={(v) => update({ usecaseW: v })} min={80} max={300} />
          </Row>
          <Row label="用例高度">
            <NumInput value={s.usecaseH} onChange={(v) => update({ usecaseH: v })} min={40} max={160} />
          </Row>
          <Row label="双边模式">
            <Toggle value={s.dualSide} onChange={(v) => update({ dualSide: v })} />
          </Row>
        </Section>
      )}

      <Section title="画布交互">
        <Row label="固定布局（禁止拖拽）">
          <Toggle name="fixedLayout" value={s.fixedLayout} onChange={(v) => update({ fixedLayout: v })} />
        </Row>
        <Row label="智能参考线（对齐显示红线）">
          <Toggle name="smartGuides" value={s.smartGuides} onChange={(v) => update({ smartGuides: v })} />
        </Row>
        <Row label="吸附网格">
          <Toggle name="snapToGrid" value={s.snapToGrid} onChange={(v) => update({ snapToGrid: v })} />
        </Row>
        {/* 兼容开关：v0.7 及以前"空白左键拖动"就是平移画布，
            P1 改成了框选。老用户肌肉记忆改不过来时可以打开这个回到旧行为。 */}
        <Row label="空白拖动=平移（兼容旧版）">
          <Toggle name="blankDragPan" value={s.blankDragPan} onChange={(v) => update({ blankDragPan: v })} />
        </Row>
        <Row label="显示标尺">
          <Toggle name="showRuler" value={s.showRuler} onChange={(v) => update({ showRuler: v })} />
        </Row>
        <Row label="显示小地图">
          <Toggle name="showMinimap" value={s.showMinimap} onChange={(v) => update({ showMinimap: v })} />
        </Row>
      </Section>

      {(kind === 'erTotal' || kind === 'erSingle' || kind === 'erd' || kind === 'structure' || kind === 'flowchart') && (
        <Section title="布局密度">
          <div style={{ display: 'flex', gap: 6 }}>
            {densityBtn('compact', '紧凑')}
            {densityBtn('standard', '标准')}
            {densityBtn('loose', '宽松')}
          </div>
        </Section>
      )}
    </div>
  )
}

/** memo：拖拽节点时参数面板不参与重渲染 */
export default memo(SettingsPanelImpl)
