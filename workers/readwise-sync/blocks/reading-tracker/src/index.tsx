import { NotionDataSource, type DataSourceQueryItem } from "@notionhq/custom-blocks/data-sources"
import { NotionCustomBlock, useQuerySubscription } from "@notionhq/custom-blocks/react"
import { StrictMode, useMemo } from "react"
import ReactDOM from "react-dom/client"

import "@fontsource/gloock/400.css"
import "@fontsource/barlow-semi-condensed/500.css"
import "@fontsource/barlow-semi-condensed/600.css"
import "./block.css"
import { App, type AppProps } from "./App.tsx"
import { HighlightSource } from "./lib/highlights.ts"
import { toBook, toGoals, toHighlights, type Getter } from "./rows.ts"
import type { ReadingBook } from "./types/reading.ts"

/** The host caps a query at 999 rows. */
const LIMIT = { limit: 999 }

const FINISHED = NotionDataSource.fromKey("books").createQuery({
	filter: {
		and: [
			{ key: "shelf", select: { equals: "Finished" } },
			{ key: "finished", date: { isNotEmpty: true } },
		],
	},
	sorts: [{ key: "finished", direction: "descending" }],
})
const READING = NotionDataSource.fromKey("books").createQuery({
	filter: { key: "shelf", select: { equals: "Currently Reading" } },
})
const GOALS = NotionDataSource.fromKey("goals").createQuery({})

const getter = (item: DataSourceQueryItem): Getter => (key) => item.data.getPropertyByKey(key) as ReturnType<Getter>

const toBooks = (items: readonly DataSourceQueryItem[], status: ReadingBook["status"]) =>
	items.flatMap(
		(item) => toBook({ cover: item.data.cover, get: getter(item) }, status) ?? [],
	)

/**
 * Read when a book is opened. If the database is unmapped or closed to this
 * viewer there are no highlights, and the book's details leave them out.
 */
function useNotionHighlights(readwiseId: string) {
	const query = useMemo(
		() =>
			NotionDataSource.fromKey("highlights").createQuery({
				// A book without the id has no highlights, and no row has this one.
				filter: { key: "readwiseId", richText: { equals: readwiseId || "none" } },
				sorts: [{ key: "location", direction: "ascending" }],
			}),
		[readwiseId],
	)
	const { status, items } = useQuerySubscription(query, LIMIT)
	const highlights = useMemo(
		() => toHighlights(items.map((item) => ({ id: item.page.target.pageId, get: getter(item) }))),
		[items],
	)
	return readwiseId && status === "loading" && items.length === 0 ? null : highlights
}

function Block() {
	const finished = useQuerySubscription(FINISHED, LIMIT)
	const reading = useQuerySubscription(READING, LIMIT)
	// Goals are optional: while they load, fail or stay unmapped, the goal bar is left out.
	const goals = useQuerySubscription(GOALS, LIMIT)

	const books = useMemo(
		() => [...toBooks(reading.items, "currently_reading"), ...toBooks(finished.items, "finished")],
		[finished.items, reading.items],
	)
	const goalByYear = useMemo(() => toGoals(goals.items.map(getter)), [goals.items])

	const failed = [finished, reading].find((s) => s.status === "error")
	const loading = [finished, reading].some((s) => s.status === "loading" && s.items.length === 0)
	const props: AppProps =
		failed?.status === "error"
			? { status: "error", message: failed.error.message, books: [], goals: goalByYear }
			: { status: loading ? "loading" : "ready", books, goals: goalByYear, truncated: finished.hasMore }

	return (
		<HighlightSource.Provider value={useNotionHighlights}>
			<App {...props} />
		</HighlightSource.Provider>
	)
}

const NONE = { books: [], goals: new Map<number, number>() }

const root = document.getElementById("root")
if (!root) throw new Error("Missing #root element")

if (new URLSearchParams(window.location.search).has("mock")) {
	// `?mock` renders invented books outside Notion.
	void import("./mock.ts").then(({ mockData, mockHighlights }) => {
		ReactDOM.createRoot(root).render(
			<StrictMode>
				<HighlightSource.Provider value={mockHighlights}>
					<App status="ready" {...mockData()} />
				</HighlightSource.Provider>
			</StrictMode>,
		)
	})
} else {
	ReactDOM.createRoot(root).render(
		<StrictMode>
			<NotionCustomBlock
				fallback={<App status="loading" {...NONE} />}
				errorFallback={(error) => <App status="error" message={error.message} {...NONE} />}
			>
				<Block />
			</NotionCustomBlock>
		</StrictMode>,
	)
}
