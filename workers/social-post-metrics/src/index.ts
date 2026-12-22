import { Worker } from "@notionhq/workers"

const worker = new Worker()
export default worker

/**
 * Social post metrics: the performance of the one post you are looking at.
 *
 * Meant for the page layout of the `Social Content` database (one placement
 * covers every post page). The block finds its post through the containing
 * page's id and reads that row through the bound data source, then compares
 * it with the other published posts on the same channel.
 *
 * Every key is a plain number property that Scheduled.so fills in. The
 * database's `Impressions`, `Engagement`, `Reactions`, `Comments` and
 * `Shares` columns are formulas that only decorate these numbers (an emoji
 * prefix, or the rate computed below); a block reads a formula as a text
 * fallback, so it recomputes from the raw counts instead.
 *
 * The `sc_linkedin_*` names are Scheduled.so's, and hold the counts for every
 * channel it publishes to (an X post's impressions land in
 * `sc_linkedin_impressions` too), so the block labels them without the
 * channel.
 */
worker.customBlock("socialPostMetrics", {
	path: "./blocks/post-metrics",
	command: "npx vite build",
	output: "dist",
	version: 1,
	// Deliberately no `containing_page` grant. Approval of a containing-page
	// grant follows the page, so in a page layout, where every row is a
	// different containing page, Notion asked viewers to approve the block
	// again on every post (TKT-1132). The page the block sits on is itself a
	// row of the bound source, which `page.read` on `data_source:posts`
	// already covers, and that approval is given once per data source.
	grants: [{ action: "page.read", resource: "data_source:posts" }],
	dataSources: {
		posts: {
			name: "Social posts",
			description:
				"The Social Content data source. The block shows the row of the page it sits on, and benchmarks it against the other published rows.",
			icon: { type: "emoji", emoji: "📣" },
			properties: {
				title: { name: "Name", description: "Post title.", type: "title" },
				status: {
					name: "Status",
					description: "Status property. Only rows in the Complete group count as benchmarks, and Canceled ones are dropped.",
					type: "status",
				},
				channel: {
					name: "Channel",
					description: "Multi-select. A post is compared with published posts sharing at least one channel.",
					type: "multi_select",
				},
				publishedAt: { name: "Publication Date", description: "When the post went out.", type: "date" },
				impressions: { name: "sc_linkedin_impressions", description: "Impressions (any channel).", type: "number" },
				reactions: { name: "sc_linkedin_reactions", description: "Reactions / likes.", type: "number" },
				comments: { name: "sc_linkedin_comments", description: "Comments.", type: "number" },
				shares: { name: "sc_linkedin_shares", description: "Shares / reposts.", type: "number" },
				clicks: { name: "sc_post_clicks", description: "Link clicks. Optional.", type: "number" },
				profileViews: {
					name: "sc_linkedin_profile_views",
					description: "Profile views from the post. Optional.",
					type: "number",
				},
				followersGained: {
					name: "sc_linkedin_followers_gained",
					description: "Followers gained from the post. Optional.",
					type: "number",
				},
				reach: { name: "Reach", description: "Reach (entered by hand for some channels). Optional.", type: "number" },
				saves: { name: "Saves", description: "Saves. Optional.", type: "number" },
				sends: { name: "Sends", description: "Sends. Optional.", type: "number" },
			},
		},
	},
})
