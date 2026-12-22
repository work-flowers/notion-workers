import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import { useContainingPage, useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useMemo, useState } from "react"

import type { Post } from "./metrics.ts"
import { normalizePageId, toPost } from "./rows.ts"

export const DATA_SOURCE_KEY = "posts"
/** The host caps a query at 999 rows; ~520 posts have impressions today. */
const PEER_LIMIT = 999

/**
 * The id of the page hosting the block. custom-blocks 0.8 doesn't hand out
 * the containing page's id, but its snapshot carries the page URL, which ends
 * in it. Same approach as partnerstack-sync's program summary.
 *
 * The block declares no `containing_page` grant (see `src/index.ts`): the
 * containing page is a Social Content row, covered by the data source grant.
 * If the host ever refuses that read, `error` carries its message so the
 * block says so instead of claiming it is on the wrong page.
 */
export function useContainingPageId(): { id: string | null; resolved: boolean; error?: string } {
	const containing = useContainingPage()
	const page = containing.status === "success" && containing.type === "page" ? containing.page : null
	const settledWithoutPage =
		containing.status === "error" || (containing.status === "success" && containing.type !== "page")
	const [id, setId] = useState<string | null>(null)
	const [resolved, setResolved] = useState(false)
	const [error, setError] = useState<string | undefined>(undefined)
	const hasPage = page !== null
	useEffect(() => {
		setId(null)
		setResolved(false)
		setError(undefined)
		if (!page) return
		return page.subscribe({
			onSnapshot: (data) => {
				setId(normalizePageId(data.url))
				setError(undefined)
				setResolved(true)
			},
			onError: (e) => {
				setId(null)
				setError("code" in e && e.code ? `${e.code}: ${e.message}` : e.message)
				setResolved(true)
			},
		})
		// Every containing-page reference resolves to the current host page.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [hasPage])
	const containingError = containing.status === "error" ? containing.error.message : undefined
	return {
		id,
		resolved: resolved || settledWithoutPage,
		...((error ?? containingError) ? { error: error ?? containingError } : {}),
	}
}

export type PostState =
	| { status: "loading" }
	| { status: "ready"; post: Post }
	| { status: "error"; message: string }

/** Follows one row of the bound source live, so a metrics refresh shows up without a reload. */
export function usePost(pageId: string | null): PostState {
	const [state, setState] = useState<PostState>({ status: "loading" })
	useEffect(() => {
		setState({ status: "loading" })
		if (!pageId) return
		return NotionDataSource.fromKey(DATA_SOURCE_KEY)
			.page(pageId)
			.subscribe({
				onSnapshot: (data) => setState({ status: "ready", post: toPost(pageId, data.getPropertiesByKey()) }),
				onError: (error) => setState({ status: "error", message: error.message }),
			})
	}, [pageId])
	return state
}

export type PeersState = { posts: Post[]; isLoading: boolean; error?: string }

/** Every row with impressions; `peersFor()` narrows it to the post's channels. */
export function usePeers(): PeersState {
	const query = useMemo(
		() =>
			NotionDataSource.fromKey(DATA_SOURCE_KEY).createQuery({
				filter: { key: "impressions", number: { greaterThan: 0 } },
			}),
		[],
	)
	const snapshot = useQuerySubscription(query, { limit: PEER_LIMIT })
	return useMemo(() => {
		const posts: Post[] = []
		for (const item of snapshot.items) {
			const target = item.page.target
			const id = "pageId" in target ? normalizePageId(target.pageId) : null
			if (id) posts.push(toPost(id, item.data.getPropertiesByKey()))
		}
		return {
			posts,
			isLoading: snapshot.status === "loading",
			...(snapshot.status === "error" ? { error: snapshot.error.message } : {}),
		}
	}, [snapshot])
}
