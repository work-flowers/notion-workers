/**
 * Seeded fixtures for `?mock`: the dashboard outside Notion, for layout work
 * and screenshots. Invented Zaps, deterministic numbers (same seed, same
 * picture), and a fixed "today" unless `?today=YYYY-MM-DD` is given.
 */

import type { AppData } from "./App.tsx"
import { addDays, dayRange, periodOf, type LogEntry, type UsageRow, type Zap } from "./model.ts"

function rng(seed: number) {
	let s = seed >>> 0
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0
		return s / 2 ** 32
	}
}

const ZAPS: { name: string; runs: number; perRun: number; status?: "Disabled" | "deleted" }[] = [
	{ name: "Calendar event to meeting note", runs: 40, perRun: 2 },
	{ name: "New contact to CRM", runs: 12, perRun: 3.5 },
	{ name: "Invoice paid to accounting", runs: 4, perRun: 6 },
	{ name: "Email attachments to Drive", runs: 18, perRun: 1.2 },
	{ name: "Form submission to Slack", runs: 9, perRun: 1 },
	{ name: "Daily digest", runs: 1, perRun: 9 },
	{ name: "Event registration to attendance", runs: 6, perRun: 4 },
	{ name: "Deal won to project", runs: 1.5, perRun: 7 },
	{ name: "Bank feed to table", runs: 24, perRun: 0.2 },
	{ name: "Comment sync", runs: 14, perRun: 1.5, status: "Disabled" },
	{ name: "Old newsletter mirror", runs: 5, perRun: 2, status: "deleted" },
	{ name: "Duplicate contact merge", runs: 2, perRun: 3 },
]

const TIME_ZONE = "Asia/Singapore"

export function mockData(picked: string | null): AppData {
	const today = new URLSearchParams(window.location.search).get("today") ?? "2026-12-09"
	const earliest = addDays(today, -70)
	const random = rng(42)
	const rows: UsageRow[] = []
	const zaps: Zap[] = []
	ZAPS.forEach((z, i) => {
		const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
		if (z.status !== "deleted") {
			zaps.push({ workflowId: id, name: z.name, status: z.status ?? "Enabled", link: `https://zapier.com/workflow/${id}` })
		}
		for (const day of dayRange(earliest, today)) {
			// Turned off three weeks ago; deleted a month ago.
			if (z.status === "Disabled" && day > addDays(today, -21)) continue
			if (z.status === "deleted" && day > addDays(today, -30)) continue
			// A step-up in one Zap over the last week, so "What changed" has a story.
			const surge = i === 1 && day >= addDays(today, -7) ? 2.2 : 1
			const runs = Math.round(z.runs * surge * (0.6 + random() * 0.8) * (day === today ? 0.45 : 1))
			if (runs === 0) continue
			const tasks = Math.round(runs * z.perRun * 0.25 * (0.85 + random() * 0.3))
			rows.push({
				day,
				workflowId: id,
				zap: z.name,
				runs,
				skipped: Math.round(runs * 0.1 * random()),
				failed: random() < 0.05 ? 1 : 0,
				tasks,
				unmatched: i === 7 && random() < 0.2 ? 1 : 0,
				lastRun: `${day}T${day === today ? "05" : "15"}:42:00Z`,
				timeZone: TIME_ZONE,
			})
		}
	})
	const log: LogEntry[] = [
		{ id: "plan", title: "Professional, 2,000 tasks", date: "2026-11-02", kind: "Plan", ngzTasks: null, allTasks: null, planTasks: 2000 },
		{ id: "r1", title: "Usage page", date: addDays(today, -3), kind: "Reading", ngzTasks: 300, allTasks: 420, planTasks: null },
		{ id: "r2", title: "Usage page", date: addDays(today, -12), kind: "Reading", ngzTasks: 1_640, allTasks: 1_900, planTasks: null },
		{ id: "n1", title: "Comment sync turned off", date: addDays(today, -21), kind: "Note", ngzTasks: null, allTasks: null, planTasks: null },
		{ id: "n2", title: "New contact to CRM now enriches every contact", date: addDays(today, -7), kind: "Note", ngzTasks: null, allTasks: null, planTasks: null },
	]
	return {
		status: "ready",
		rows,
		zaps,
		log,
		logAvailable: true,
		today,
		timeZone: TIME_ZONE,
		earliest,
		period: periodOf(picked ?? today, 2),
		truncated: false,
	}
}
