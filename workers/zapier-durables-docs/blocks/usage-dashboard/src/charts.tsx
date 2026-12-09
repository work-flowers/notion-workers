/**
 * Hand-drawn SVG charts, laid out in real pixels from a measured width (the
 * newsletter-dashboard pattern). Each chart takes plain numbers; nothing here
 * knows about Zapier or Notion.
 *
 * Every mark carries a `<title>`, so hovering anywhere gives the exact figure
 * without a tooltip layer, and the tables beside each chart carry the same
 * numbers for anyone not using a pointer.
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
	return (
		<div className="tu-chart" ref={ref}>
			<svg width={width} height={height + PAD.top + PAD.bottom} role="img" aria-label={label}>
				<Grid ticks={ticks} y={y} left={PAD.left} right={PAD.left + inner} />
				<XLabels days={days} x={x} y={PAD.top + height + 18} width={inner} />
				{series.map((s) => (
					<g key={s.key} style={{ color: `var(${s.cssVar})` }}>
						<path className={`tu-line${s.dashed ? " is-dashed" : ""}${s.thin ? " is-thin" : ""}`} d={path(s.values)} />
						{s.values.map((v, i) =>
							v === null ? null : (
								<circle key={i} className="tu-hit-dot" cx={x(i)} cy={y(v)} r={5}>
									<title>{`${s.label}, ${shortDay(days[i])}: ${fmt(v)}`}</title>
								</circle>
							),
						)}
					</g>
				))}
			</svg>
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
					return (
						<g key={d} className={`tu-day${selected === d ? " is-selected" : ""}`} onClick={() => !future.has(d) && onSelect(d)}>
							<rect className="tu-hit" x={x(i) - band / 2} y={PAD.top} width={band} height={height} />
							{g !== null && g > 0 ? (
								<rect className="tu-ghost" x={x(i) - bar / 2 - 2} y={y(g)} width={bar + 4} height={y(0) - y(g)} />
							) : null}
							{!future.has(d) ? (
								<rect className="tu-bar" x={x(i) - bar / 2} y={y(values[i])} width={bar} height={Math.max(0, y(0) - y(values[i]))} rx={2} />
							) : null}
							{marks.has(d) ? <circle className="tu-mark" cx={x(i)} cy={PAD.top + 4} r={4} /> : null}
							<title>
								{future.has(d)
									? `${shortDay(d)}: still to come`
									: `${shortDay(d)}: ${fmt(values[i])} tasks${g !== null ? `, ${fmt(g)} the same day last period` : ""}${marks.has(d) ? " (note)" : ""}`}
							</title>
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
	return (
		<div className="tu-hbars">
			{items.map((i) => (
				<button
					key={i.key}
					type="button"
					className={`tu-hbar-row${i.faded ? " is-faded" : ""}`}
					onClick={i.onClick}
					disabled={!i.onClick}
					title={i.title}
				>
					<span className="tu-hbar-label">{i.label}</span>
					<span className="tu-hbar-track">
						<span className={`tu-hbar${i.accent ? " is-accent" : ""}`} style={{ width: `${(i.value / max) * 100}%` }} />
					</span>
					<span className="tu-hbar-value">{format(i.value)}</span>
				</button>
			))}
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
	const height = 180
	const inner = Math.max(80, width - PAD.left - PAD.right)
	const totals = counts.map((c) => series.reduce((a, s) => a + (c[s.id] ?? 0), 0))
	const { top, ticks } = axis(Math.max(1, ...totals))
	const band = inner / Math.max(1, days.length)
	const bar = Math.max(2, Math.min(28, band * 0.62))
	const x = (i: number) => PAD.left + band * i + band / 2
	const y = (v: number) => PAD.top + height * (1 - v / top)
	return (
		<div className="tu-chart" ref={ref}>
			<svg width={width} height={height + PAD.top + PAD.bottom} role="img" aria-label="Runs per day by Zap">
				<Grid ticks={ticks} y={y} left={PAD.left} right={PAD.left + inner} />
				<XLabels days={days} x={x} y={PAD.top + height + 18} width={inner} />
				{days.map((d, i) => {
					let base = 0
					return (
						<g key={d}>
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
									>
										<title>{`${shortDay(d)}, ${s.name}: ${fmt(v)} runs`}</title>
									</rect>
								)
							})}
						</g>
					)
				})}
			</svg>
			<Legend items={series.map((s) => ({ label: s.name, cssVar: s.cssVar, swatch: true }))} />
		</div>
	)
}
