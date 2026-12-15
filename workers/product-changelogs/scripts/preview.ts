// Dry run against the live feeds: builds what the first sync cycle would write
// (empty state) without touching Notion. `npm run preview -- <out dir>` also
// writes each body to <out dir>/<key>.md for reading.
import { mkdirSync, writeFileSync } from "node:fs";
import { FEEDS, fetchText, pendingEntries } from "../src/index.js";

const outDir = process.argv[2];
if (outDir) mkdirSync(outDir, { recursive: true });
let bad = 0;
for (const feed of FEEDS) {
	const entries = await pendingEntries(feed, {}, fetchText);
	console.log(`${feed.id}: ${entries.length} entries`);
	for (const e of entries) {
		const prose = e.body.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
		const raw = /(^|[^\\])<(?!br\s*\/?>)/im.test(prose);
		if (raw) bad++;
		console.log(`  ${e.key}  ${e.date}  ${e.body.length} chars${raw ? "  RAW HTML" : ""}`);
		if (outDir) writeFileSync(`${outDir}/${e.key.replace(/[/:]/g, "_")}.md`, e.body);
	}
}
if (bad) process.exitCode = 1;
