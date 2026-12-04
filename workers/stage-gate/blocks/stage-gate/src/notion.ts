/**
 * custom-blocks 0.8 adapter, kept so the rest of the block reads rows the way
 * it did on 0.1.x.
 *
 * Since 0.6 schemas live on `NotionDataSource.subscribe()` rather than the
 * query snapshot, and `useDataSource` became `useQuerySubscription`.
 * `useDataSource` here keeps the old hook's flat `{ items, propertyIdsByKey,
 * propertySchemasByKey, … }` contract; `notion-rows.ts` turns each row back
 * into the 0.1 shape.
 *
 * Both files are copied into every block in the repo, byte-identical, so a fix
 * is a copy, not a merge. Blocks don't share code through `packages/shared`
 * yet: it is server-side CommonJS, and pulling it into a browser bundle needs
 * Vite and deploy changes this migration didn't take on.
 */

import { NotionDataSource } from "@notionhq/custom-blocks/data-sources"
import type {
	CustomBlockQueryDataSourceErrorInfo,
	DataSourceQueryOptions,
	DataSourceState,
	NotionDataSourceSchema,
} from "@notionhq/custom-blocks/data-sources"
import { useContainingPage, useQuerySubscription } from "@notionhq/custom-blocks/react"
import { useEffect, useMemo, useState } from "react"

import { normalizePageId, propertyIdsFromSource, toRow, type PropertySchema, type Row } from "./notion-rows.ts"

export * from "./notion-rows.ts"

export type DataSourceOptions = DataSourceQueryOptions & { limit?: number }

/** The 0.1 `useDataSource` snapshot. */
export type DataSourceView = {
	items: Row[]
	propertyIdsByKey: Record<string, string | undefined>
	/** Undefined until the source's metadata loads, or when it is unbound or unavailable. */
	collectionSchema?: NotionDataSourceSchema
	propertySchemasById: Record<string, PropertySchema>
	propertySchemasByKey: Record<string, PropertySchema | undefined>
	isLoading: boolean
	hasMore: boolean
	error?: { code?: string; message: string }
}

/** Follows the source's binding and schema (`NotionDataSource.subscribe`). */
function useSourceState(key: string): DataSourceState {
	const [state, setState] = useState<DataSourceState>({ status: "success", type: "loading" })
	useEffect(() => {
		setState({ status: "success", type: "loading" })
		return NotionDataSource.fromKey(key).subscribe(setState)
	}, [key])
	return state
}

/**
 * 0.1's `useDataSource(key, { limit, filter, sorts })`, over 0.8's
 * `useQuerySubscription` plus the source subscription for schemas.
 */
export function useDataSource(key: string, options: DataSourceOptions = {}): DataSourceView {
	const { limit, ...queryOptions } = options
	const query = useQuerySubscription(NotionDataSource.fromKey(key).createQuery(queryOptions), {
		...(limit === undefined ? {} : { limit }),
	})
	const source = useSourceState(key)

	return useMemo<DataSourceView>(() => {
		const available = source.status === "success" && source.type === "available" ? source : undefined
		const propertySchemasById: Record<string, PropertySchema> = {}
		if (available) {
			for (const [id, property] of Object.entries(available.getPropertiesById())) {
				if (property) propertySchemasById[id] = property
			}
		}
		const schema: NotionDataSourceSchema | undefined = available ? { propertiesById: propertySchemasById } : undefined
		const propertyIdsByKey = available ? propertyIdsFromSource(available.getPropertiesByKey()) : {}
		const propertySchemasByKey: Record<string, PropertySchema | undefined> = {}
		for (const [k, id] of Object.entries(propertyIdsByKey)) {
			propertySchemasByKey[k] = id === undefined ? undefined : propertySchemasById[id]
		}
		const queryError: CustomBlockQueryDataSourceErrorInfo | undefined = query.status === "error" ? query.error : undefined
		// An unbound or unavailable source is not an error here, as in 0.1: it
		// shows as a missing `collectionSchema`, and blocks word that themselves.
		const error = queryError ?? (source.status === "error" ? source.error : undefined)
		return {
			items: query.items.map((item) => toRow(item, propertyIdsByKey)),
			propertyIdsByKey,
			collectionSchema: schema,
			propertySchemasById,
			propertySchemasByKey,
			isLoading: query.status === "loading" || (source.status === "success" && source.type === "loading"),
			hasMore: query.hasMore,
			...(error ? { error: { code: "code" in error ? String(error.code) : undefined, message: error.message } } : {}),
		}
	}, [key, query, source])
}

/**
 * The id of the page hosting the block, or null (not on a page, not loaded
 * yet, or unreadable). 0.8 no longer hands out the containing page's id: its
 * reference is just `{ type: "containing_page" }`. A snapshot still carries
 * the page URL, which ends in the id, so read it from there.
 */
export function useContainingPageId(): string | null {
	const containing = useContainingPage()
	const page = containing.status === "success" && containing.type === "page" ? containing.page : null
	const [id, setId] = useState<string | null>(null)
	// Every containing-page reference resolves to the current host page, so
	// the effect keys on whether there is one, not on the reference object.
	const hasPage = page !== null
	useEffect(() => {
		setId(null)
		if (!page) return
		return page.subscribe({
			onSnapshot: (data) => setId(normalizePageId(data.url)),
			onError: () => setId(null),
		})
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [hasPage])
	return id
}
