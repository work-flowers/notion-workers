import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeMarkdownV2Literals as esc } from "./markdownV2";

test("escapes < and $ in prose", () => {
	assert.equal(esc("Costs $5 for a <details> tag"), "Costs \\$5 for a \\<details> tag");
	assert.equal(esc("a < b and $x$"), "a \\< b and \\$x\\$");
});

test("keeps <br> tags", () => {
	assert.equal(esc("one<br><br>two<br />three<BR/>"), "one<br><br>two<br />three<BR/>");
});

test("leaves code spans and fences alone", () => {
	assert.equal(esc("use `<mention>` or `$PATH`, not <x>"), "use `<mention>` or `$PATH`, not \\<x>");
	assert.equal(esc("```ts\nconst a = `<b>${c}`;\n```\n$1"), "```ts\nconst a = `<b>${c}`;\n```\n\\$1");
	assert.equal(esc("~~~\n<a>\n```\n<b>\n~~~\n<c>"), "~~~\n<a>\n```\n<b>\n~~~\n\\<c>");
});

test("does not double-escape", () => {
	assert.equal(esc("already \\< and \\$"), "already \\< and \\$");
});

test("leaves other markdown untouched", () => {
	const md = "## Heading\n\n- **bold** _it_ [link](https://x.com/a?b=c)\n> quote";
	assert.equal(esc(md), md);
});
