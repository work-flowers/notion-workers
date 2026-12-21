import type { Post } from "./metrics.ts"

/**
 * Fictional fixture for `?mock`, shaped like Social Content rows. Not a
 * snapshot of real posts: this repo is public.
 */
function post(id: string, channels: string[], impressions: number, reactions: number, comments: number, shares: number, extra: Partial<Post> = {}): Post {
	return {
		id,
		title: `Post ${id}`,
		status: "Published ✅",
		channels,
		publishedAt: "2026-11-01T02:00:00.000Z",
		impressions,
		reactions,
		comments,
		shares,
		clicks: 0,
		profileViews: 0,
		followersGained: 0,
		reach: null,
		saves: null,
		sends: null,
		...extra,
	}
}

const LI = "LI@dchiuten"
const X = "X@dtrain_v2"

export const MOCK_POSTS: Post[] = [
	post("p01", [LI], 1840, 41, 9, 2, { clicks: 12, profileViews: 6, followersGained: 2 }),
	post("p02", [LI], 950, 18, 3, 0, { clicks: 4, profileViews: 2 }),
	post("p03", [LI], 3120, 77, 21, 5, { clicks: 30, profileViews: 15, followersGained: 6 }),
	post("p04", [LI], 610, 9, 1, 0),
	post("p05", [LI], 1210, 25, 4, 1, { clicks: 7 }),
	post("p06", [LI], 780, 14, 2, 1),
	post("p07", [X], 120, 3, 0, 1),
	post("p08", [X], 45, 1, 0, 0),
	post("p09", [LI], 2050, 52, 11, 3, { clicks: 18, profileViews: 9, followersGained: 3 }),
	post("p10", [LI], 1400, 30, 6, 2, { clicks: 9, profileViews: 4 }),
	post("p11", [LI], 0, 0, 0, 0, { status: "Canceled ☠️" }),
]

/** `?mock&post=p07` picks another fixture; `?mock&post=new` shows the empty state. */
export function mockPost(id: string | null): Post {
	if (id === "new") return post("new", [LI], 0, 0, 0, 0, { impressions: null, reactions: null, comments: null, shares: null, publishedAt: null, status: "Ideas 🧠" })
	return MOCK_POSTS.find((p) => p.id === id) ?? MOCK_POSTS[2]
}
