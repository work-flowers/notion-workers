import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanBody, type Feed, keyFor, pageToMarkdown, parseLabelToISO, parseRssItems, pubDateToISO, sliceEntry } from "./feeds.js";

const mintlify: Feed = { url: "u", id: "lovable", product: "Lovable", icon: "i", body: { kind: "mintlify", page: "https://docs.lovable.dev/changelog" } };
const page: Feed = { url: "u", id: "claude", product: "Claude", icon: "i", body: { kind: "page", since: "2026-12-14" } };

test("dates from labels and pubDates", () => {
	assert.equal(parseLabelToISO("Dec 4, 2026"), "2026-12-04");
	assert.equal(parseLabelToISO("September 30, 2026"), "2026-09-30");
	assert.equal(parseLabelToISO("Week of Dec 4"), null);
	assert.equal(pubDateToISO("Mon, 14 Dec 2026 21:02:41 GMT"), "2026-12-14");
	assert.equal(pubDateToISO("Tue Dec 01 2026 00:00:00 GMT+0000 (Coordinated Universal Time)"), "2026-12-01");
});

test("keys match the ones the Zap wrote", () => {
	assert.deepEqual(keyFor(mintlify, { title: "Dec 14, 2026", link: "x", pubDate: "" }), { key: "lovable:2026-12-14", date: "2026-12-14" });
	assert.deepEqual(keyFor(page, { title: "t", link: "https://claude.com/resources/articles/make-widgets/?x=1", pubDate: "Mon, 14 Dec 2026 17:47:10 GMT" }), {
		key: "claude:resources/articles/make-widgets",
		date: "2026-12-14",
	});
	assert.ok("skip" in keyFor(mintlify, { title: "Not a date", link: "", pubDate: "" }));
});

test("rss items, CDATA unwrapped", () => {
	const xml = `<rss><channel><item><title><![CDATA[A & B]]></title><link>https://x.com/a</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item><item><title>C &amp; D</title><link>https://x.com/b</link></item></channel></rss>`;
	assert.deepEqual(parseRssItems(xml), [
		{ title: "A & B", link: "https://x.com/a", pubDate: "Tue, 01 Dec 2026 00:00:00 GMT" },
		{ title: "C & D", link: "https://x.com/b", pubDate: "" },
	]);
});

test("slices one date's section", () => {
	const md = "**Dec 14, 2026**\n\n### A\n\nbody a\n\n**Dec 13, 2026**\n\nbody b";
	assert.equal(sliceEntry(md, "Dec 14, 2026")?.trim(), "### A\n\nbody a");
	assert.equal(sliceEntry(md, "Dec 12, 2026"), null);
});

test("no raw HTML survives cleanBody", () => {
	const out = cleanBody("<details><summary>x</summary>\n\nCosts $5 [doc](/a.md)\n\n```\n<keep>\n```", "https://docs.lovable.dev");
	assert.ok(!/(^|[^\\])<(?!br)/m.test(out.replace(/```[\s\S]*?```/g, "")), out);
	assert.match(out, /\\\$5/);
	assert.match(out, /\]\(https:\/\/docs\.lovable\.dev\/a\)/);
	assert.match(out, /```\n<keep>\n```/);
});

test("page to markdown: article only, lead image first, no screen-reader suffix", () => {
	const html = `<html><head><meta property="og:image" content="https://x.com/og.png"><title>T</title></head><body>
<nav>Menu stuff</nav><article><h1>Title</h1><p>First paragraph of the article, long enough for Readability to keep it as content. ${"More words here. ".repeat(20)}</p>
<h2>Getting started</h2><p>See <a href="/help">help (opens in new tab)</a> for a <code>&lt;tag&gt;</code> and a <b>bold</b> raw &lt;thing&gt;.</p></article><footer>Footer</footer></body></html>`;
	const md = pageToMarkdown(html, "https://x.com/a/b");
	assert.ok(md.startsWith("![](https://x.com/og.png)"), md);
	assert.match(md, /## Getting started/);
	assert.match(md, /\[help\]\(https:\/\/x\.com\/help\)/);
	assert.match(md, /`<tag>`/);
	assert.match(md, /raw \\<thing>/);
	assert.doesNotMatch(md, /Footer|Menu stuff/);
});
