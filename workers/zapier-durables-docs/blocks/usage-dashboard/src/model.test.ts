import assert from "node:assert/strict"
import { test } from "node:test"

import {
	cumulative,
	movers,
	periodOf,
	periodsBetween,
	readings,
	settingsFrom,
	summarize,
	zapStates,
	type LogEntry,
	type UsageRow,
} from "./model.ts"
import { toLog, toUsage, windowsFor, MAX_WINDOWS, type Getter } from "./rows.ts"

const row = (day: string, workflowId: string, tasks: number, runs = 1): UsageRow => ({
	day,
	workflowId,
	zap: workflowId.toUpperCase(),
	runs,
	skipped: 0,
	failed: 0,
	tasks,
	unmatched: 0,
	lastRun: `${day}T10:00:00Z`,
	timeZone: "Asia/Singapore",
})

const entry = (e: Partial<LogEntry>): LogEntry => ({
	id: e.id ?? "x",
	title: "",
	date: null,
	kind: null,
	ngzTasks: null,
	allTasks: null,
	planTasks: null,
	...e,
})

test("periods start on the billing day, clamped to short months", () => {
	assert.deepEqual(periodOf("2026-12-09", 2), { start: "2026-12-02", end: "2027-01-01" })
	assert.deepEqual(periodOf("2026-12-01", 2), { start: "2026-11-02", end: "2026-12-01" })
	assert.deepEqual(periodOf("2027-02-15", 31), { start: "2027-01-31", end: "2027-02-27" })
	assert.deepEqual(periodOf("2027-02-28", 31), { start: "2027-02-28", end: "2027-03-30" })
	assert.deepEqual(
		periodsBetween("2026-10-20", "2026-12-09", 2).map((p) => p.start),
		["2026-12-02", "2026-11-02", "2026-10-02"],
	)
})

test("the newest Plan entry sets plan and billing day", () => {
	const log = [
		entry({ id: "a", kind: "Plan", date: "2026-06-01", planTasks: 750 }),
		entry({ id: "b", kind: "Plan", date: "2026-11-02", planTasks: 2000 }),
		entry({ id: "c", kind: "Note", date: "2026-12-01" }),
	]
	assert.deepEqual(settingsFrom(log), { plan: 2000, billingDay: 2 })
	assert.deepEqual(settingsFrom([]), { plan: null, billingDay: 1 })
})

test("summary: totals, 7-day rates, projection and the same point last period", () => {
	const rows: UsageRow[] = []
	// Previous period from Nov 2: 10 a day.
	for (let d = 2; d <= 30; d++) rows.push(row(`2026-11-${String(d).padStart(2, "0")}`, "a", 10))
	rows.push(row("2026-12-01", "a", 10))
	// This period: 20 a day on "a", plus a Zap since turned off at 7 a day.
	for (let d = 2; d <= 9; d++) {
		rows.push(row(`2026-12-${String(d).padStart(2, "0")}`, "a", 20))
		rows.push(row(`2026-12-${String(d).padStart(2, "0")}`, "off", 7))
	}
	const state = zapStates([
		{ workflowId: "a", name: "A", status: "Enabled", pageId: null },
		{ workflowId: "off", name: "Off", status: "Disabled", pageId: null },
	])
	const period = periodOf("2026-12-09", 2)
	const s = summarize(rows, period, "2026-12-09", { plan: 2000, billingDay: 2 }, state, "2026-11-02")

	assert.equal(s.isCurrent, true)
	assert.equal(s.tasks, 8 * 27)
	assert.equal(s.daysElapsed, 8)
	assert.equal(s.daysLeft, 23) // Dec 10 .. Jan 1
	// Last 7 full days are Dec 2..8: all of them on both Zaps.
	assert.equal(s.rate7, 27)
	assert.equal(s.rate7Active, 20)
	// Nov 25..Dec 1: only "a", at 10.
	assert.equal(s.ratePrev7, 10)
	assert.equal(s.projected, 8 * 27 + 20 * 23)
	assert.equal(s.prevSamePoint, 80) // Nov 2..9
	assert.equal(s.prevPartial, false)
	assert.equal(s.budgetPerDayLeft, (2000 - 216) / 24)
})

test("a previous period with no data from its first day is partial", () => {
	const rows = [row("2026-11-20", "a", 5), row("2026-12-03", "a", 5)]
	const s = summarize(rows, periodOf("2026-12-03", 2), "2026-12-03", { plan: null, billingDay: 2 }, () => "active", "2026-11-20")
	assert.equal(s.prevPartial, true)
	assert.equal(s.plan, null)
	assert.equal(s.budgetPerDayLeft, null)
})

test("running total stops at today and aligns the previous period by day", () => {
	const rows = [row("2026-11-02", "a", 4), row("2026-11-03", "a", 6), row("2026-12-02", "a", 1), row("2026-12-03", "a", 2)]
	const c = cumulative(rows, periodOf("2026-12-03", 2), 2, "2026-12-03")
	assert.deepEqual(c.slice(0, 3).map((d) => [d.total, d.previous]), [
		[1, 4],
		[3, 10],
		[null, 10],
	])
})

test("movers compare the last 7 full days with the 7 before", () => {
	const rows = [row("2026-12-08", "up", 14), row("2026-11-30", "down", 70), row("2026-12-09", "today", 700)]
	const m = movers(rows, "2026-12-09", () => "active", null)
	assert.deepEqual(m.rising.map((r) => [r.workflowId, r.change]), [["up", 2]])
	assert.deepEqual(m.falling.map((r) => [r.workflowId, r.change]), [["down", -10]])
})

test("a Zap missing from the Zaps database reads as deleted, unless none loaded", () => {
	const s = zapStates([{ workflowId: "a", name: "A", status: "Enabled", pageId: null }])
	assert.equal(s("a"), "active")
	assert.equal(s("gone"), "deleted")
	assert.equal(zapStates(null)("gone"), "active")
})

test("readings compare against the estimate from the period start to their day", () => {
	const rows = [row("2026-12-02", "a", 50), row("2026-12-05", "a", 50), row("2026-12-06", "a", 999)]
	const lines = readings([entry({ kind: "Reading", date: "2026-12-05", ngzTasks: 80 })], rows, 2)
	assert.equal(lines[0].estimate, 100)
	assert.equal(lines[0].diffPct, 0.25)
})

const props = (values: Record<string, unknown>): Getter => (key) => (values[key] ?? null) as ReturnType<Getter>

test("rows read Notion property values and skip rows without a day or Zap", () => {
	const r = toUsage(
		props({
			day: { type: "date", date: { start: "2026-12-09" } },
			workflowId: { type: "rich_text", richText: [{ plainText: "wf-1" }] },
			zapName: { type: "rich_text", richText: [{ plainText: "My " }, { plainText: "Zap" }] },
			tasks: { type: "number", number: 12 },
			runs: { type: "number", number: 3 },
		}),
	)
	assert.equal(r?.day, "2026-12-09")
	assert.equal(r?.zap, "My Zap")
	assert.equal(r?.tasks, 12)
	assert.equal(r?.failed, 0)
	assert.equal(toUsage(props({ workflowId: { type: "rich_text", richText: [{ plainText: "x" }] } })), null)

	const l = toLog("p1", props({ kind: { type: "select", select: { name: "Something else" } } }))
	assert.equal(l.kind, null)
})

test("query windows are fixed weeks, newest first, capped", () => {
	const { windows, dropped } = windowsFor([{ start: "2026-11-02", end: "2026-12-09" }])
	assert.equal(dropped, false)
	assert.ok(windows[0].start <= "2026-12-09" && windows[0].end >= "2026-12-09")
	assert.ok(windows.at(-1)!.start <= "2026-11-02")
	// Weeks start on Mondays, so the same week is always the same query.
	for (const w of windows) assert.equal(new Date(`${w.start}T00:00:00Z`).getUTCDay(), 1)
	const wide = windowsFor([{ start: "2026-01-01", end: "2026-12-09" }])
	assert.equal(wide.windows.length, MAX_WINDOWS)
	assert.equal(wide.dropped, true)
})
