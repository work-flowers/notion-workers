import "@notionhq/custom-blocks/nds.css"
import { NotionDataSource, type DataSourceQueryItem, type DataSourceQueryOptions } from "@notionhq/custom-blocks/data-sources"
import { openExternalUrl, openPage } from "@notionhq/custom-blocks/navigation"
import { NotionCustomBlock, useQuerySubscription, useTheme } from "@notionhq/custom-blocks/react"
import { StrictMode, useMemo } from "react"
import ReactDOM from "react-dom/client"

import { App, type Actions, type AppData } from "./App.tsx"
import { mockPosts } from "./mock.ts"
import type { Post } from "./model.ts"
import { toPost, yearWindows, YEAR_WINDOWS, type Getter, type YearWindow } from "./rows.ts"
import "./dashboard.css"

/** The host caps a query at 999 rows. */
const ROW_LIMIT = 999

const params = new URLSearchParams(window.location.search)
const isMock = params.has("mock")

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"

function todayIn(zone: string): string {
	try {
		return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now())
	} catch {
		return new Date().toISOString().slice(0, 10)
	}
}

const getter = (item: DataSourceQueryItem): Getter => (key) => item.data.getPropertyByKey(key) as ReturnType<Getter>

function Shell({ theme, children }: { theme: "light" | "dark"; children: React.ReactNode }) {
	return (
		<div className="nds sc-root" data-display-mode={theme} data-mock={isMock ? "true" : undefined}>
			{children}
		</div>
	)
}

function windowOptions(w: YearWindow): DataSourceQueryOptions {
	const before = { key: "publishedAt", date: { before: w.before } }
	return {
		filter: w.onOrAfter ? { and: [{ key: "publishedAt", date: { onOrAfter: w.onOrAfter } }, before] } : before,
		sorts: [{ key: "publishedAt", direction: "descending" }],
	}
}

type Snapshot = ReturnType<typeof useQuerySubscription>

/** One query per calendar year (the host's 999-row cap), merged and de-duplicated by page id. */
function usePosts(today: string) {
	const windows = yearWindows(today)
	const snaps: Snapshot[] = []
	for (let i = 0; i < YEAR_WINDOWS; i++) {
		// eslint-disable-next-line react-hooks/rules-of-hooks -- fixed count
		snaps.push(useQuerySubscription(NotionDataSource.fromKey("posts").createQuery(windowOptions(windows[i])), { limit: ROW_LIMIT }))
	}
	return useMemo(() => {
		const seen = new Set<string>()
		const posts: Post[] = []
		let loading = false
		let truncated = false
		let error: string | null = null
		for (const s of snaps) {
			if (s.status === "loading") loading = true
			if (s.status === "error") error = s.error.message
			if (s.hasMore) truncated = true
			for (const item of s.items) {
				const id = item.page.target.pageId
				if (seen.has(id)) continue
				seen.add(id)
				const post = toPost(id, getter(item), timeZone, today)
				if (post) posts.push(post)
			}
		}
		return { posts, loading, truncated, error }
		// eslint-disable-next-line react-hooks/exhaustive-deps -- snapshots are the inputs
	}, [today, ...snaps])
}

function Dashboard() {
	const theme = useTheme()
	const today = todayIn(timeZone)
	const { posts, loading, truncated, error } = usePosts(today)

	const data: AppData = {
		status: error ? "error" : loading && posts.length === 0 ? "loading" : "ready",
		message: error ?? undefined,
		stale: loading,
		posts,
		today,
		truncated,
	}
	const actions: Actions = {
		openPost: (id) => void openPage(NotionDataSource.fromKey("posts").page(id), { mode: "side_peek" }),
		openUrl: (url) => void openExternalUrl(url),
	}
	return (
		<Shell theme={theme}>
			<App data={data} actions={actions} />
		</Shell>
	)
}

/** `?mock` renders from seeded fixtures outside Notion; `?mock&theme=dark` too. */
function MockRoot() {
	const theme = params.get("theme") === "dark" ? "dark" : "light"
	const today = todayIn(timeZone)
	const posts = useMemo(() => mockPosts(today), [today])
	return (
		<Shell theme={theme}>
			<App
				data={{ status: "ready", posts, today, truncated: false }}
				actions={{ openPost: (id) => console.info("open post", id), openUrl: (url) => console.info("open url", url) }}
			/>
		</Shell>
	)
}

const noActions: Actions = { openPost: () => {}, openUrl: () => {} }

function NotionRoot() {
	const fallbackTheme = window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"
	const today = todayIn(timeZone)
	return (
		<NotionCustomBlock
			fallback={
				<Shell theme={fallbackTheme}>
					<App data={{ status: "loading", posts: [], today, truncated: false }} actions={noActions} />
				</Shell>
			}
			errorFallback={(error) => (
				<Shell theme={fallbackTheme}>
					<App data={{ status: "error", message: error.message, posts: [], today, truncated: false }} actions={noActions} />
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
