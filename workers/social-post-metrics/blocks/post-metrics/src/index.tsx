import "@notionhq/custom-blocks/nds.css"
import { NotionCustomBlock, useTheme } from "@notionhq/custom-blocks/react"
import { StrictMode, useState } from "react"
import ReactDOM from "react-dom/client"

import { App, type AppState } from "./App.tsx"
import { MOCK_POSTS, mockPost } from "./mock.ts"
import { useContainingPageId, usePeers, usePost } from "./notion.ts"
import "./post-metrics.css"

const params = new URLSearchParams(window.location.search)
const isMock = params.has("mock")

function Shell({ theme, children }: { theme: "light" | "dark"; children: React.ReactNode }) {
	return (
		<div className="nds pm-shell" data-display-mode={theme} data-mock={isMock ? "true" : undefined}>
			{children}
		</div>
	)
}

function prefersDark(): boolean {
	return Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches)
}

function Block() {
	const theme = useTheme()
	// Read once per mount: "3d ago" doesn't need to tick.
	const [nowMs] = useState(() => Date.now())
	const containing = useContainingPageId()
	const post = usePost(containing.id)
	const peers = usePeers()

	let state: AppState
	if (containing.error) state = { status: "error", message: `couldn't read the page this block is on (${containing.error})` }
	else if (containing.resolved && !containing.id) state = { status: "no-post" }
	else if (post.status === "error") {
		// The page exists but isn't a row of the bound source (or isn't readable through it).
		state = { status: "no-post", detail: post.message }
	} else if (post.status === "loading") state = { status: "loading" }
	else
		state = {
			status: "ready",
			post: post.post,
			peers: peers.posts,
			peersLoading: peers.isLoading,
			nowMs,
			...(peers.error ? { peersError: peers.error } : {}),
		}

	return (
		<Shell theme={theme}>
			<App {...state} />
		</Shell>
	)
}

/** `?mock` renders from fixture data outside Notion (`&post=p07`, `&post=new`, `&theme=dark`). */
function MockRoot() {
	const theme = params.get("theme") === "dark" ? "dark" : "light"
	return (
		<Shell theme={theme}>
			<App
				status="ready"
				post={mockPost(params.get("post"))}
				peers={MOCK_POSTS}
				peersLoading={false}
				nowMs={Date.parse("2026-12-21T00:00:00Z")}
			/>
		</Shell>
	)
}

function NotionRoot() {
	const fallbackTheme = prefersDark() ? "dark" : "light"
	return (
		<NotionCustomBlock
			fallback={
				<Shell theme={fallbackTheme}>
					<App status="loading" />
				</Shell>
			}
			errorFallback={(error) => (
				<Shell theme={fallbackTheme}>
					<App status="error" message={error.message} />
				</Shell>
			)}
		>
			<Block />
		</NotionCustomBlock>
	)
}

const root = document.getElementById("root")
if (!root) throw new Error("Missing #root element")

ReactDOM.createRoot(root).render(<StrictMode>{isMock ? <MockRoot /> : <NotionRoot />}</StrictMode>)
