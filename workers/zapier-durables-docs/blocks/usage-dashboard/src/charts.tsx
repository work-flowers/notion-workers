/**
 * Hand-drawn SVG charts, laid out in real pixels from a measured width (the
 * newsletter-dashboard pattern). Each chart takes plain numbers; nothing here
 * knows about Zapier or Notion.
 *
 * Hovering a chart shows a tooltip with the exact figures for that day (an
 * HTML layer, not SVG `<title>`, which Notion's frame doesn't reliably show),
 * and the tables beside each chart carry the same numbers for anyone not
 * using a pointer.
 */

import { useLayoutEffect, useRef, useState } from "react"

export function useMeasuredWidth(): [React.RefObject<HTMLDivElement | null>, number] {
	const ref = useRef<HTMLDivElement | null>(null)
	const [width, setWidth] = useState(640)
	useLayoutEffect(() => {
		const node = ref.current
		if (!node) return
		const observer = new ResizeObserver((entries) => {
			const next = entries[0]?.contentRect.width
			if (next && next > 0) setWidth(next)
		})
		observer.observe(node)
		return () => observer.disconnect()
	}, [])
	return [ref, width]
}

export const fmt = (n: number) => Math.round(n).toLocaleString("en-US")
export const fmt1 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** A step giving about four gridlines on round numbers. */
function niceStep(max: number): number {
	const magnitude = 10 ** Math.floor(Math.log10(Math.max(max, 1)))
	for (const multiple of [1, 2, 2.5, 5, 10]) {
		const step = magnitude * multiple
		if (max / step <= 4.2) return step
	}
	return magnitude * 10
}

function axis(max: number) {
	const step = niceStep(max)
	const top = Math.max(step, Math.ceil(max / step) * step)
	return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) }
}

/** `2026-12-09` → `9 Dec`. */
export function shortDay(day: string): string {
	const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
	return `${+day.slice(8, 10)} ${months[+day.slice(5, 7) - 1]}`
}

const PAD = { top: 12, right: 16, bottom: 24, left: 48 }

// -- Tooltip ----------------------------------------------------------------------

export type TipRow = { label: string; value: string; cssVar?: string; dashed?: boolean; swatch?: boolean; muted?: boolean }
export type TipContent = { title: string; rows: TipRow[]; foot?: string }
type TipState = (TipContent & { x: number; y: number }) | null

/** Tooltip state for one chart, positioned in the chart container's pixels. */
export function useTip() {
	const [tip, setTip] = useState<TipState>(null)
	const show = (e: React.PointerEvent, container: HTMLElement | null, content: TipContent) => {
		if (!container) return
		const box = container.getBoundingClientRect()
		setTip({ ...content, x: e.clientX - box.left, y: e.clientY - box.top })
	}
	return { tip, show, hide: () => setTip(null) }
}

export function Tooltip({ tip, width }: { tip: TipState; width: number }) {
	if (!tip) return null
	const flip = tip.x > width - 220
	const style: React.CSSProperties = {
		left: flip ? undefined : tip.x + 14,
		right: flip ? width - tip.x + 14 : undefined,
		top: Math.max(0, tip.y - 12),
	}
	return (
		<div className="tu-tip" style={style} role="presentation">
			<div className="tu-tip-title">{tip.title}</div>
			{tip.rows.map((r, i) => (
				<div key={`${r.label}-${i}`} className={`tu-tip-row${r.muted ? " is-muted" : ""}`} style={r.cssVar ? { color: `var(${r.cssVar})` } : undefined}>
					{r.cssVar ? <span className={r.swatch ? "tu-swatch" : `tu-key${r.dashed ? " is-dashed" : ""}`} /> : <span className="tu-tip-nokey" />}
					<span className="tu-tip-label">{r.label}</span>
					<span className="tu-tip-value">{r.value}</span>
				</div>
			))}
			{tip.foot ? <div className="tu-tip-foot">{tip.foot}</div> : null}
		</div>
	)
}

/** The index of the band under the pointer, for charts with one band per day. */
function bandAt(e: React.PointerEvent, svg: SVGSVGElement | null, left: number, band: number, count: number): number | null {
	if (!svg) return null
	const px = e.clientX - svg.getBoundingClientRect().left - left
	const i = Math.floor(px / band)
	return i >= 0 && i < count ? i : null
}

function Grid({ ticks, y, left, right }: { ticks: number[]; y: (v: number) => number; left: number; right: number }) {
	return (
		<>
			{ticks.map((t) => (
				<g key={t}>
					<line className="tu-grid" x1={left} x2={right} y1={y(t)} y2={y(t)} />
					<text className="tu-axis-text" x={left - 8} y={y(t) + 4} textAnchor="end">
						{fmt(t)}
					</text>
				</g>
			))}
		</>
	)
}

function XLabels({ days, x, y, width }: { days: string[]; x: (i: number) => number; y: number; width: number }) {
	const stride = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor(width / 56))))
	return (
		<>
			{days.map((d, i) =>
				i % stride === 0 ? (
					<text key={d} className="tu-axis-text" x={x(i)} y={y} textAnchor="middle">
						{shortDay(d)}
					</text>
				) : null,
			)}
		</>
	)
}

export type LineSeries = {
	key: string
	label: string
	cssVar: string
	values: (number | null)[]
	dashed?: boolean
	thin?: boolean
}

/** Lines over a shared day axis; null breaks a line. */
export function LineChart({ days, series, height = 220, label }: { days: string[]; series: LineSeries[]; height?: number; label: string }) {
	const [ref, width] = useMeasuredWidth()
	const svgRef = useRef<SVGSVGElement | null>(null)
	const { tip, show, hide } = useTip()
	const [hover, setHover] = useState<number | null>(null)
	const inner = Math.max(80, width - PAD.left - PAD.right)
	const max = Math.max(1, ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)))
	const { top, ticks } = axis(max)
	const x = (i: number) => PAD.left + (days.length > 1 ? (i * inner) / (days.length - 1) : inner / 2)
	const y = (v: number) => PAD.top + height * (1 - v / top)
	const path = (values: (number | null)[]) => {
		let d = ""
		let pen = false
		values.forEach((v, i) => {
			if (v === null) {
				pen = false
				return
			}
			d += `${pen ? "L" : "M"}${x(i)},${y(v)} `
			pen = true
		})
		return d
	}
	const step = days.length > 1 ? inner / (days.length - 1) : inner
	const onMove = (e: React.PointerEvent) => {
		const i = bandAt(e, svgRef.current, PAD.left - step / 2, step, days.length)
		if (i === null) return onLeave()
		const rows = series
			.filter((s) => s.values[i] !== null)
			.map((s) => ({ label: s.label, value: fmt(s.values[i] as number), cssVar: s.cssVar, dashed: s.dashed }))
		if (rows.length === 0) return onLeave()
		setHover(i)
		show(e, ref.current, { title: shortDay(days[i]), rows })
	}
	const onLeave = () => {
		setHover(null)
		hide()
	}
	return (
		<div className="tu-chart" ref={ref}>
			<svg ref={svgRef} width={width} height={height + PAD.top + PAD.bottom} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={onLeave}>
				<Grid ticks={ticks} y={y} left={PAD.left} right={PAD.left + inner} />
				<XLabels days={days} x={x} y={PAD.top + height + 18} width={inner} />
				{hover !== null ? <line className="tu-crosshair" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + height} /> : null}
				{series.map((s) => (
					<g key={s.key} style={{ color: `var(${s.cssVar})` }}>
						<path className={`tu-line${s.dashed ? " is-dashed" : ""}${s.thin ? " is-thin" : ""}`} d={path(s.values)} />
						{hover !== null && s.values[hover] !== null ? (
							<circle className="tu-dot" cx={x(hover)} cy={y(s.values[hover] as number)} r={4} />
						) : null}
					</g>
				))}
				<rect className="tu-hit" x={PAD.left - step / 2} y={PAD.top} width={inner + step} height={height} />
			</svg>
			<Tooltip tip={tip} width={width} />
			<Legend items={series.map((s) => ({ label: s.label, cssVar: s.cssVar, dashed: s.dashed }))} />
		</div>
	)
}

export function Legend({ items }: { items: { label: string; cssVar: string; dashed?: boolean; swatch?: boolean }[] }) {
	return (
		<ul className="tu-legend">
			{items.map((i) => (
				<li key={i.label} style={{ color: `var(${i.cssVar})` }}>
					<span className={i.swatch ? "tu-swatch" : `tu-key${i.dashed ? " is-dashed" : ""}`} />
					<span className="tu-legend-label">{i.label}</span>
				</li>
			))}
		</ul>
	)
}

/**
 * Daily bars. `ghost` draws the previous period's same day behind each bar,
 * `budget` a horizontal rule, `marks` a dot over days with a note. A click on
 * a day selects it.
 */
export function DayBars({
	days,
	values,
	ghost,
	budget,
	marks,
	selected,
	future,
	onSelect,
}: {
	days: string[]
	values: number[]
	ghost: (number | null)[]
	budget: number | null
	marks: Set<string>
	selected: string | null
	future: Set<string>
	onSelect: (day: string) => void
}) {
	const [ref, width] = useMeasuredWidth()
	const { tip, show, hide } = useTip()
	const [hover, setHover] = useState<string | null>(null)
	const height = 180
	const inner = Math.max(80, width - PAD.left - PAD.right)
	const max = Math.max(1, ...values, ...ghost.filter((v): v is number => v !== null), budget ?? 0)
	const { top, ticks } = axis(max)
	const band = inner / Math.max(1, days.length)
	const bar = Math.max(2, Math.min(28, band * 0.62))
	const x = (i: number) => PAD.left + band * i + band / 2
	const y = (v: number) => PAD.top + height * (1 - v / top)
	return (
		<div className="tu-chart" ref={ref}>
			<svg width={width} height={height + PAD.top + PAD.bottom} role="img" aria-label="Tasks per day">
				<Grid ticks={ticks} y={y} left={PAD.left} right={PAD.left + inner} />
				<XLabels days={days} x={x} y={PAD.top + height + 18} width={inner} />
				{days.map((d, i) => {
					const g = ghost[i]
					const tipFor = (): TipContent => {
						if (future.has(d)) return { title: shortDay(d), rows: [], foot: "Still to come" }
						const rows: TipRow[] = [{ label: "Tasks", value: fmt(values[i]), cssVar: "--series-1", swatch: true }]
						if (g !== null) rows.push({ label: "Same day last period", value: fmt(g), muted: true })
						if (budget !== null) rows.push({ label: "Even pace", value: fmt(budget), muted: true })
						return { title: shortDay(d), rows, foot: `${marks.has(d) ? "Has a note. " : ""}Click for the Zaps behind it.` }
					}
					return (
						<g
							key={d}
							className={`tu-day${selected === d ? " is-selected" : ""}${hover === d ? " is-hover" : ""}`}
							onClick={() => !future.has(d) && onSelect(d)}
							onPointerMove={(e) => {
								setHover(d)
								show(e, ref.current, tipFor())
							}}
							onPointerLeave={() => {
								setHover(null)
								hide()
							}}
						>
							<rect className="tu-hit" x={x(i) - band / 2} y={PAD.top} width={band} height={height} />
							{g !== null && g > 0 ? (
								<rect className="tu-ghost" x={x(i) - bar / 2 - 2} y={y(g)} width={bar + 4} height={y(0) - y(g)} />
							) : null}
							{!future.has(d) ? (
								<rect className="tu-bar" x={x(i) - bar / 2} y={y(values[i])} width={bar} height={Math.max(0, y(0) - y(values[i]))} rx={2} />
							) : null}
							{marks.has(d) ? <circle className="tu-mark" cx={x(i)} cy={PAD.top + 4} r={4} /> : null}
						</g>
					)
				})}
				{budget !== null ? (
					<g>
						<line className="tu-budget" x1={PAD.left} x2={PAD.left + inner} y1={y(budget)} y2={y(budget)} />
						<text className="tu-budget-label" x={PAD.left + inner} y={y(budget) - 4} textAnchor="end">
							{`Even pace ${fmt(budget)}/day`}
						</text>
					</g>
				) : null}
			</svg>
			<Tooltip tip={tip} width={width} />
		</div>
	)
}

/** Horizontal bars, one per labelled item; a click calls `onClick`. */
export function HBars({
	items,
	format,
}: {
	items: { key: string; label: string; value: number; accent?: boolean; faded?: boolean; title: string; onClick?: () => void }[]
	format: (n: number) => string
}) {
	const max = Math.max(1, ...items.map((i) => i.value))
	const [ref, width] = useMeasuredWidth()
	const { tip, show, hide } = useTip()
	return (
		<div className="tu-hbars tu-chart" ref={ref}>
			{items.map((i) => (
				<button
					key={i.key}
					type="button"
					className={`tu-hbar-row${i.faded ? " is-faded" : ""}`}
					onClick={i.onClick}
					disabled={!i.onClick}
					aria-label={i.title}
					onPointerMove={(e) => show(e, ref.current, { title: i.label, rows: [], foot: i.title.startsWith(`${i.label}: `) ? i.title.slice(i.label.length + 2) : i.title })}
					onPointerLeave={hide}
				>
					<span className="tu-hbar-label">{i.label}</span>
					<span className="tu-hbar-track">
						<span className={`tu-hbar${i.accent ? " is-accent" : ""}`} style={{ width: `${(i.value / max) * 100}%` }} />
					</span>
					<span className="tu-hbar-value">{format(i.value)}</span>
				</button>
			))}
			<Tooltip tip={tip} width={width} />
		</div>
	)
}

/** Stacked daily bars, one colour per series. */
export function StackedBars({
	days,
	series,
	counts,
}: {
	days: string[]
	series: { id: string; name: string; cssVar: string }[]
	counts: Record<string, number>[]
}) {
	const [ref, width] = useMeasuredWidth()
	const svgRef = useRef<SVGSVGElement | null>(null)
	const { tip, show, hide } = useTip()
	const [hover, setHover] = useState<number | null>(null)
	const height = 180
	const inner = Math.max(80, width - PAD.left - PAD.right)
	const totals = counts.map((c) => series.reduce((a, s) => a + (c[s.id] ?? 0), 0))
	const { top, ticks } = axis(Math.max(1, ...totals))
	const band = inner / Math.max(1, days.length)
	const bar = Math.max(2, Math.min(28, band * 0.62))
	const x = (i: number) => PAD.left + band * i + band / 2
	const y = (v: number) => PAD.top + height * (1 - v / top)
	const onMove = (e: React.PointerEvent) => {
		const i = bandAt(e, svgRef.current, PAD.left, band, days.length)
		if (i === null) return onLeave()
		const rows = series
			.filter((s) => (counts[i][s.id] ?? 0) > 0)
			.reverse()
			.map((s) => ({ label: s.name, value: fmt(counts[i][s.id]), cssVar: s.cssVar, swatch: true }))
		setHover(i)
		show(e, ref.current, { title: shortDay(days[i]), rows, foot: `${fmt(totals[i])} runs in all` })
	}
	const onLeave = () => {
		setHover(null)
		hide()
	}
	return (
		<div className="tu-chart" ref={ref}>
			<svg ref={svgRef} width={width} height={height + PAD.top + PAD.bottom} role="img" aria-label="Runs per day by Zap" onPointerMove={onMove} onPointerLeave={onLeave}>
				<Grid ticks={ticks} y={y} left={PAD.left} right={PAD.left + inner} />
				<XLabels days={days} x={x} y={PAD.top + height + 18} width={inner} />
				{days.map((d, i) => {
					let base = 0
					return (
						<g key={d} className={hover === i ? "is-hover" : undefined}>
							{series.map((s) => {
								const v = counts[i][s.id] ?? 0
								if (v <= 0) return null
								const from = base
								base += v
								return (
									<rect
										key={s.id}
										className="tu-stack"
										style={{ color: `var(${s.cssVar})` }}
										x={x(i) - bar / 2}
										y={y(base)}
										width={bar}
										height={Math.max(0, y(from) - y(base))}
									/>
								)
							})}
						</g>
					)
				})}
				<rect className="tu-hit" x={PAD.left} y={PAD.top} width={inner} height={height} />
			</svg>
			<Tooltip tip={tip} width={width} />
			<Legend items={series.map((s) => ({ label: s.name, cssVar: s.cssVar, swatch: true }))} />
		</div>
	)
}
