import type { NotionPagePropertyValue } from "@notionhq/custom-blocks/pages"

import type { Post } from "./metrics.ts"

/**
 * Turns a row's typed property values (keyed by manifest key) into a `Post`.
 * Reads `data.getPropertiesByKey()` directly rather than through the 0.1
 * adapter the older blocks carry. A restricted or unmapped value reads as
 * unknown (null), never as 0.
 */
export type PropertiesByKey = Readonly<Record<string, NotionPagePropertyValue | undefined>>

function readable(v: NotionPagePropertyValue | undefined): v is NotionPagePropertyValue {
	return !!v && !("restricted" in v && v.restricted === true)
}

function num(v: NotionPagePropertyValue | undefined): number | null {
	return readable(v) && v.type === "number" ? v.number : null
}

function text(v: NotionPagePropertyValue | undefined): string {
	if (!readable(v)) return ""
	if (v.type === "title") return (v.title ?? []).map((t) => t.plainText ?? "").join("")
	return ""
}

function option(v: NotionPagePropertyValue | undefined): string | null {
	if (!readable(v)) return null
	if (v.type === "status") return v.status?.name ?? null
	if (v.type === "select") return v.select?.name ?? null
	return null
}

function options(v: NotionPagePropertyValue | undefined): string[] {
	if (!readable(v) || v.type !== "multi_select") return []
	return (v.multiSelect ?? []).map((o) => o.name).filter((n): n is string => !!n)
}

function date(v: NotionPagePropertyValue | undefined): string | null {
	return readable(v) && v.type === "date" ? (v.date?.start ?? null) : null
}

export function toPost(id: string, p: PropertiesByKey): Post {
	return {
		id,
		title: text(p.title),
		status: option(p.status),
		channels: options(p.channel),
		publishedAt: date(p.publishedAt),
		impressions: num(p.impressions),
		reactions: num(p.reactions),
		comments: num(p.comments),
		shares: num(p.shares),
		clicks: num(p.clicks),
		profileViews: num(p.profileViews),
		followersGained: num(p.followersGained),
		reach: num(p.reach),
		saves: num(p.saves),
		sends: num(p.sends),
	}
}

/** Dashed lowercase page id from an id or a Notion URL ending in one. */
export function normalizePageId(value: string | null | undefined): string | null {
	if (!value) return null
	const hex = value.split(/[?#]/)[0]!.replace(/-/g, "").match(/[0-9a-f]{32}(?=[^0-9a-f]*$)/i)?.[0]?.toLowerCase()
	if (!hex) return null
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
