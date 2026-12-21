import { Worker } from "@notionhq/workers"

const worker = new Worker()
export default worker

/**
 * Social content metrics dashboard.
 *
 * Bind it to the `Social Content` data source (Social and Email Marketing
 * database). Scheduled.so writes each published post's LinkedIn metrics into
 * the raw `sc_*` number columns, and that is what this block reads.
 *
 * It deliberately asks for the raw counts, not the database's `Impressions`,
 * `Engagement`, `Reactions`, `Comments` and `Shares` formulas: a block reads
 * formulas only as display strings ("👁️ 1,234"), and every rate is recomputed
 * here from summed counts (Σ engagements ÷ Σ impressions), which is not the
 * average of per-post `Engagement` values a native chart would plot.
 *
 * Read-only: no writes, so the only grant is `page.read` (queries, plus
 * opening a post in a side peek).
 */
worker.customBlock("socialContentDashboard", {
	path: "./blocks/social-content-dashboard",
	command: "npx vite build",
	output: "dist",
	version: 1,
	grants: [{ action: "page.read", resource: "data_sources" }],
	dataSources: {
		posts: {
			name: "Social posts",
			description:
				"One row per social post, with Scheduled.so's raw metric counts. Map the raw number columns (sc_linkedin_impressions etc.), not the formula columns.",
			icon: { type: "emoji", emoji: "📣" },
			properties: {
				name: { name: "Name", description: "The post's title.", type: "title" },
				publishedAt: {
					name: "Publication Date",
					description: "When the post went out. Drives the date range and the time buckets.",
					type: "date",
				},
				status: {
					name: "Status",
					description:
						"Only posts whose status contains “Published” are counted. Leave unmapped to count every dated post.",
					type: "status",
				},
				channel: {
					name: "Channel",
					description: "Where the post went out (LI@dchiuten, LIPAGE@work-flowers, X@dtrain_v2, …).",
					type: "multi_select",
				},
				type: { name: "Type", description: "The kind of post (Article Share, Humour, …).", type: "select" },
				postUrl: { name: "sc_post_url", description: "The live post, opened from the top posts table.", type: "url" },
				impressions: {
					name: "sc_linkedin_impressions",
					description: "Impressions. The denominator for engagement rate; posts without it are counted but not rated.",
					type: "number",
				},
				reactions: { name: "sc_linkedin_reactions", type: "number" },
				comments: { name: "sc_linkedin_comments", type: "number" },
				shares: { name: "sc_linkedin_shares", type: "number" },
				clicks: { name: "sc_post_clicks", type: "number" },
				followersGained: { name: "sc_linkedin_followers_gained", type: "number" },
				profileViews: { name: "sc_linkedin_profile_views", type: "number" },
				reach: { name: "Reach", description: "Optional: unique members reached.", type: "number" },
				saves: { name: "Saves", description: "Optional.", type: "number" },
				sends: { name: "Sends", description: "Optional.", type: "number" },
			},
		},
	},
})
