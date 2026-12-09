import "@notionhq/custom-blocks/nds.css"
import { NotionDataSource, type DataSourceQueryItem, type DataSourceQueryOptions } from "@notionhq/custom-blocks/data-sources"
import { openPage } from "@notionhq/custom-blocks/navigation"
import { createPage } from "@notionhq/custom-blocks/pages"
import { NotionCustomBlock, useQuerySubscription, useTheme } from "@notionhq/custom-blocks/react"
import { StrictMode, useMemo, useState } from "react"
import ReactDOM from "react-dom/client"

import { App, type Actions, type AppData, type NewLogEntry } from "./App.tsx"
import { mockData } from "./mock.ts"
import { addDays, periodOf, previousPeriod, settingsFrom, todayIn, type Period, type UsageRow } from "./model.ts"
import { MAX_WINDOWS, toLog, toUsage, toZap, windowsFor, type Getter } from "./rows.ts"
import "./dashboard.css"

/** The host caps a query at 999 rows. */
const ROW_LIMIT = 999

const params = new URLSearchParams(window.location.search)
const isMock = params.has("mock")

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"

const getter = (item: DataSourceQueryItem): Getter => (key) => item.data.getPropertyByKey(key) as ReturnType<Getter>

function Shell({ theme, children }: { theme: "light" | "dark"; children: React.ReactNode }) {
	return (
		<div className="nds tu-root" data-display-mode={theme} data-mock={isMock ? "true" : undefined}>
			{children}
		</div>
	)
}

type Snapshot = ReturnType<typeof useQuerySubscription>

function useQuery(key: string, options: DataSourceQueryOptions, limit = ROW_LIMIT): Snapshot {
	return useQuerySubscription(NotionDataSource.fromKey(key).createQuery(options), { limit })
}

function windowOptions(w: Period): DataSourceQueryOptions {
	return {
		filter: { and: [{ key: "day", date: { onOrAfter: w.start } }, { key: "day", date: { onOrBefore: w.end } }] },
		sorts: [{ key: "day", direction: "ascending" }],
	}
}

/**
 * Exactly MAX_WINDOWS subscriptions, always, so the hook count never changes.
 * Unused slots repeat the last window; equivalent queries share one
 * subscription, so a repeat costs nothing.
 */
function useWindows(windows: Period[]) {
	const padded = Array.from({ length: MAX_WINDOWS }, (_, i) => windows[Math.min(i, windows.length - 1)] ?? null)
	const snaps: Snapshot[] = []
	for (let i = 0; i < MAX_WINDOWS; i++) {
		const w = padded[i] ?? { start: "1900-01-01", end: "1900-01-01" }
		// eslint-disable-next-line react-hooks/rules-of-hooks -- fixed count
		snaps.push(useQuery("usage", windowOptions(w)))
	}
	const seen = new Set<string>()
	const rows: UsageRow[] = []
	let loading = false
	let truncated = false
	let error: string | null = null
	for (let i = 0; i < windows.length; i++) {
		const id = `${windows[i].start}`
		if (seen.has(id)) continue
		seen.add(id)
		const s = snaps[i]
		if (s.status === "loading") loading = true
		if (s.status === "error") error = s.error.message
		if (s.hasMore) truncated = true
		for (const item of s.items) {
			const r = toUsage(getter(item))
			if (r) rows.push(r)
		}
	}
	return { rows, loading, truncated, error }
}

function Dashboard() {
	const theme = useTheme()
	const [picked, setPicked] = useState<string | null>(null)

	const log = useQuery("log", { sorts: [{ key: "date", direction: "descending" }] })
	const zaps = useQuery("zaps", {})
	const first = useQuery("usage", { sorts: [{ key: "day", direction: "ascending" }] }, 1)

	const firstRow = first.items[0] ? toUsage(getter(first.items[0])) : null
	const earliest = firstRow?.day ?? null
	const timeZone = firstRow?.timeZone ?? browserZone()
	const today = todayIn(timeZone)

	const logEntries = useMemo(() => log.items.map((item) => toLog(item.page.target.pageId, getter(item))), [log.items])
	const settings = settingsFrom(logEntries)
	const period = periodOf(picked ?? today, settings.billingDay)
	const prev = previousPeriod(period, settings.billingDay)

	const floor = earliest ?? today
	const clamp = (p: Period): Period => ({ start: p.start < floor ? floor : p.start, end: p.end > today ? today : p.end })
	const { windows, dropped } = windowsFor(
		earliest ? [clamp({ start: prev.start, end: period.end }), clamp({ start: addDays(today, -14), end: today })] : [],
	)
	const usage = useWindows(windows)

	const zapList = useMemo(
		() => (zaps.status === "error" ? null : zaps.items.map((item) => toZap(item.page.target.pageId, getter(item))).filter((z) => z !== null)),
		[zaps.items, zaps.status],
	)

	const error = first.status === "error" ? first.error.message : usage.error
	const loading = first.status === "loading" || usage.loading || log.status === "loading"

	const data: AppData = {
		status: error ? "error" : loading && usage.rows.length === 0 ? "loading" : "ready",
		message: error ?? undefined,
		stale: loading,
		rows: usage.rows,
		zaps: zapList,
		log: logEntries,
		logAvailable: log.status !== "error",
		today,
		timeZone,
		earliest,
		period,
		truncated: usage.truncated || dropped,
	}

	const actions: Actions = {
		pickPeriod: (start) => setPicked(start),
		openZap: (pageId) => void openPage(NotionDataSource.fromKey("zaps").page(pageId), { mode: "side_peek" }),
		addLog: async (entry: NewLogEntry) => {
			const result = await createPage({
				parent: NotionDataSource.fromKey("log"),
				properties: {
					title: { type: "title", title: [{ type: "text", text: { content: entry.title } }] },
					date: { type: "date", date: { start: entry.date } },
					kind: { type: "select", select: { name: entry.kind } },
					...(entry.ngzTasks === null ? {} : { ngzTasks: { type: "number", number: entry.ngzTasks } }),
					...(entry.allTasks === null ? {} : { allTasks: { type: "number", number: entry.allTasks } }),
					...(entry.planTasks === null ? {} : { planTasks: { type: "number", number: entry.planTasks } }),
				},
			})
			return result.status === "success" ? null : result.error.message
		},
	}

	return (
		<Shell theme={theme}>
			<App data={data} actions={actions} />
		</Shell>
	)
}

/** `?mock` renders the dashboard from seeded fixtures outside Notion; `?mock&theme=dark` too. */
function MockRoot() {
	const theme = params.get("theme") === "dark" ? "dark" : "light"
	const [picked, setPicked] = useState<string | null>(null)
	const data = mockData(picked)
	return (
		<Shell theme={theme}>
			<App
				data={data}
				actions={{
					pickPeriod: setPicked,
					openZap: (pageId) => console.info("open Zap page", pageId),
					addLog: async () => "The mock has no database to write to.",
				}}
			/>
		</Shell>
	)
}

const empty = (status: "loading" | "error", message?: string): AppData => {
	const today = todayIn(browserZone())
	return {
		status,
		message,
		rows: [],
		zaps: null,
		log: [],
		logAvailable: false,
		today,
		timeZone: browserZone(),
		earliest: null,
		period: periodOf(today, 1),
		truncated: false,
	}
}

const noActions: Actions = { pickPeriod: () => {}, openZap: () => {}, addLog: async () => null }

function NotionRoot() {
	const fallbackTheme = window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"
	return (
		<NotionCustomBlock
			fallback={
				<Shell theme={fallbackTheme}>
					<App data={empty("loading")} actions={noActions} />
				</Shell>
			}
			errorFallback={(error) => (
				<Shell theme={fallbackTheme}>
					<App data={empty("error", error.message)} actions={noActions} />
				</Shell>
			)}
		>
			<Dashboard />
		</NotionCustomBlock>
	)
}

const root = document.getElementById("root")
if (!root) throw new Error("Missing #root element")

ReactDOM.createRoot(root).render(<StrictMode>{isMock ? <MockRoot /> : <NotionRoot />}</StrictMode>)
