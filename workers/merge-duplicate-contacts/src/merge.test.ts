// Offline checks of the merge decisions, ported from the Zap's
// corroborate.test.mjs, plus a full run against a fake Notion.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	archiveBlocker,
	corroborate,
	inaccessibleRelations,
	isAlreadyTrashed,
	isEntryLimitError,
	mergeContact,
	type PageState,
	planMerge,
	reverseOf,
	secondaryWithSourcePrimary,
	writeOverflow,
} from "./merge.js";
import type { NotionApi, NotionResponse } from "./notion.js";
import { extractPageId, isEmptyPing } from "./payload.js";

const res = (status: number, json: any = {}): NotionResponse => ({
	status,
	ok: status < 300,
	json,
	text: JSON.stringify(json),
});
const noNetwork: NotionApi = {
	request: async () => {
		throw new Error("no network in tests");
	},
};

const rt = (s: string) => [{ plain_text: s }];
const page = (props: Record<string, any>, id = "x"): PageState => ({
	id,
	gone: false,
	createdTime: null,
	properties: props,
});
const contact = (o: {
	name?: string;
	email?: string;
	secondary?: string[];
	linkedin?: string;
	note?: string;
} = {}) =>
	page({
		Name: { type: "title", title: o.name ? rt(o.name) : [] },
		"Primary Email": { type: "email", email: o.email ?? null },
		"Secondary Email": {
			type: "multi_select",
			multi_select: (o.secondary ?? []).map((n) => ({ name: n })),
		},
		Linkedin: { type: "url", url: o.linkedin ?? null },
		Note: { type: "rich_text", rich_text: o.note ? rt(o.note) : [] },
		Company: { type: "rollup", rollup: { type: "array", array: [] } },
		"Duplicate of": { type: "relation", relation: [] },
		Mailing: { type: "checkbox", checkbox: false },
	});
const withProps = (c: PageState, props: Record<string, any>, id?: string): PageState => ({
	...c,
	id: id ?? c.id,
	properties: { ...c.properties, ...props },
});
const relation = (...ids: string[]) => ({ type: "relation", relation: ids.map((id) => ({ id })) });

test("corroborate: a person's call stands unless LinkedIn profiles differ", () => {
	assert.equal(
		corroborate(
			contact({ name: "Lionel Sim", linkedin: "https://linkedin.com/in/lionel-sim" }),
			contact({ name: "Sachin Kolekar", linkedin: "https://linkedin.com/in/sachin-k" }),
		).merge,
		false,
	);
	assert.equal(
		corroborate(
			contact({ name: "Grace Tang", linkedin: "https://linkedin.com/in/grace-tang-1" }),
			contact({ name: "Tang Grace", linkedin: "https://linkedin.com/in/grace-tang-2" }),
		).merge,
		false,
	);
	assert.equal(corroborate(contact({ name: "Sim Lionel" }), contact({ name: "Lionel Sim" })).merge, true);
	assert.equal(
		corroborate(
			contact({ name: "A B", linkedin: "https://www.linkedin.com/in/marcuscheu/" }),
			contact({ name: "C D", linkedin: "http://linkedin.com/in/marcuscheu" }),
		).merge,
		true,
	);
	assert.equal(
		corroborate(
			contact({ name: "Ustaz Syakir" }),
			contact({ name: "Syakir Samsaimon", linkedin: "https://linkedin.com/in/syakir" }),
		).merge,
		true,
	);
	assert.ok(
		corroborate(contact({ name: "New Contact" }), contact({ name: "Alasdair Bell" })).reason.startsWith(
			"set by a person",
		),
	);
});

test("the source's Primary Email survives as a Secondary", async () => {
	assert.deepEqual(secondaryWithSourcePrimary("b@x.com", "a@x.com", [{ name: "c@x.com" }]), [
		{ name: "c@x.com" },
		{ name: "b@x.com" },
	]);
	assert.equal(secondaryWithSourcePrimary("A@X.com", "a@x.com", []), null);
	assert.equal(secondaryWithSourcePrimary("B@x.com", "a@x.com", [{ name: "b@X.com" }]), null);
	assert.equal(secondaryWithSourcePrimary("b@x.com", null, []), null);
	assert.equal(secondaryWithSourcePrimary(null, "a@x.com", []), null);

	const plan = await planMerge(
		noNetwork,
		contact({ name: "annag579 Gibeva", email: "annagibaeva05@gmail.com", secondary: ["old@x.com"] }),
		contact({ name: "Anna Gibaeva", email: "anna.gibaeva@effem.com", secondary: ["t@x.com"] }),
	);
	assert.deepEqual(plan.patch["Secondary Email"], {
		multi_select: [{ name: "t@x.com" }, { name: "old@x.com" }, { name: "annagibaeva05@gmail.com" }],
	});
	assert.equal(plan.patch["Primary Email"], undefined);
});

test("fill, never overwrite; OR checkboxes; never copy duplicate relations", async () => {
	const plan = await planMerge(
		noNetwork,
		withProps(contact({ name: "A B", note: "src" }), {
			Mailing: { type: "checkbox", checkbox: true },
			"Duplicate of": relation("t"),
			"Possible duplicate of": relation("y"),
		}),
		contact({ name: "B A", note: "tgt" }),
	);
	assert.equal(plan.patch.Note, undefined);
	assert.deepEqual(plan.patch.Mailing, { checkbox: true });
	assert.equal(plan.patch["Duplicate of"], undefined);
	assert.equal(plan.patch["Possible duplicate of"], undefined);
	const empty = await planMerge(noNetwork, contact({ name: "A B", note: "src" }), contact({ name: "A B" }));
	assert.deepEqual(empty.patch.Note, { rich_text: rt("src") });
});

test("one-entry properties fill an empty target with one entry only", async () => {
	const people = (...ids: string[]) => ({ type: "people", people: ids.map((id) => ({ id })) });
	let plan = await planMerge(
		noNetwork,
		withProps(contact({ name: "A" }), { Owner: people("b"), "Comment Access": people("b") }),
		withProps(contact({ name: "A" }), { Owner: people("a"), "Comment Access": people("a") }),
	);
	assert.equal(plan.patch.Owner, undefined);
	assert.deepEqual(plan.patch["Comment Access"], { people: [{ id: "a" }, { id: "b" }] });
	plan = await planMerge(
		noNetwork,
		withProps(contact({ name: "A" }), { Owner: people("b", "a"), "Contact Form": relation("f1") }),
		withProps(contact({ name: "A" }), { Owner: people(), "Contact Form": relation() }),
	);
	assert.deepEqual(plan.patch.Owner, { people: [{ id: "b" }] });
	assert.deepEqual(plan.patch["Contact Form"], { relation: [{ id: "f1" }] });
	assert.deepEqual(
		[
			isEntryLimitError('Notion 400 x: {"code":"validation_error"}', { X: { people: [{ id: "a" }, { id: "b" }] } }),
			isEntryLimitError('Notion 400 x: {"code":"validation_error"}', { X: { people: [{ id: "a" }] } }),
		],
		[true, false],
	);
});

test("relation unions over 100 go to the overflow, never the PATCH", async () => {
	const targetIds = Array.from({ length: 100 }, (_, i) => `m${i}`);
	const plan = await planMerge(
		noNetwork,
		withProps(contact({ name: "A" }), { "Meeting Notes": relation("new", "m3") }),
		withProps(contact({ name: "A" }), { "Meeting Notes": relation(...targetIds) }, "target"),
	);
	assert.equal(plan.patch["Meeting Notes"], undefined);
	assert.deepEqual(plan.overflow, [{ property: "Meeting Notes", targetCount: 100, additions: ["new"] }]);
	assert.deepEqual(reverseOf({ relation: { type: "dual_property", dual_property: { synced_property_name: "Contacts" } } }), {
		reverse: "Contacts",
		why: null,
	});
});

test("overflow is linked from the related side as a union, and capped", async () => {
	const meeting = (id: string, contacts: string[], extra = {}) => ({
		object: "page",
		id,
		in_trash: false,
		properties: { Contacts: { id: "RH", type: "relation", relation: contacts.map((c) => ({ id: c })), has_more: false } },
		...extra,
	});
	const pages: Record<string, any> = {
		m1: meeting("m1", ["source"]),
		m2: meeting("m2", ["source", "target"]),
		m3: meeting("m3", ["source"], { in_trash: true }),
	};
	const patches: any[] = [];
	const api: NotionApi = {
		request: async (method, path, body) => {
			const id = path.split("/pages/")[1];
			if (method === "PATCH") {
				patches.push([id, (body as any).properties]);
				return res(200);
			}
			return pages[id] ? res(200, pages[id]) : res(404);
		},
	};
	const schema = {
		"Meeting Notes": { type: "relation", relation: { type: "dual_property", dual_property: { synced_property_name: "Contacts" } } },
		Memories: { type: "relation", relation: { type: "single_property", single_property: {} } },
	};
	const out = await writeOverflow(api, schema, [
		{ property: "Meeting Notes", targetCount: 100, additions: ["m1", "m2", "m3"] },
		{ property: "Memories", targetCount: 100, additions: ["x1"] },
	], "target");
	assert.deepEqual(patches, [["m1", { Contacts: { relation: [{ id: "source" }, { id: "target" }] } }]]);
	assert.deepEqual(out.incomplete.map((x) => x.property), ["Meeting Notes", "Memories"]);
	assert.ok(/\+2 link/.test(out.copied[0].how));

	const capped = await writeOverflow(noNetwork, schema, [
		{ property: "Meeting Notes", targetCount: 150, additions: Array.from({ length: 11 }, (_, i) => `m${i}`) },
	], "target");
	assert.equal(capped.copied.length, 0);
	assert.ok(/cap/.test(capped.incomplete[0].why));
});

test("archive blockers and the already-trashed answer", () => {
	assert.equal(archiveBlocker({ hasContent: false, sourceOlder: false }), null);
	assert.notEqual(archiveBlocker({ hasContent: true, sourceOlder: false }), null);
	assert.notEqual(archiveBlocker({ hasContent: null, sourceOlder: false }), null);
	assert.notEqual(archiveBlocker({ hasContent: false, sourceOlder: true }), null);
	assert.notEqual(archiveBlocker({ hasContent: false, sourceOlder: false, mergeIncomplete: "x" }), null);
	assert.deepEqual(
		[
			isAlreadyTrashed(400, "Can't edit block that is archived."),
			isAlreadyTrashed(400, "body failed validation"),
			isAlreadyTrashed(404, "archived"),
			isAlreadyTrashed(500, "archived"),
		],
		[true, false, false, false],
	);
});

test("inaccessible related databases are named", async () => {
	const api: NotionApi = {
		request: async (_m, path) => (path.includes("ds-hidden") ? res(404) : res(200, {})),
	};
	const missing = await inaccessibleRelations(api, {
		"Meeting Notes": { type: "relation", relation: { data_source_id: "ds-ok" } },
		Memories: { type: "relation", relation: { data_source_id: "ds-hidden" } },
		"Duplicate of": { type: "relation", relation: { data_source_id: "ds-hidden" } },
	});
	assert.deepEqual(missing, ["Memories (404)"]);
});

// --- a full run against a fake Notion ---------------------------------------

function fakeNotion(pages: Record<string, any>) {
	const calls: Array<[string, string, any]> = [];
	const comments: any[] = [];
	const api: NotionApi = {
		request: async (method, path, body) => {
			calls.push([method, path, body]);
			if (path.startsWith("/data_sources/")) {
				return res(200, {
					properties: {
						"Meeting Notes": { type: "relation", relation: { data_source_id: "ds-m", type: "dual_property", dual_property: { synced_property_name: "Contacts" } } },
					},
				});
			}
			if (path.startsWith("/blocks/")) return res(200, { results: [] });
			if (path.startsWith("/comments") && method === "GET") return res(200, { results: comments });
			if (path === "/comments") {
				comments.push({ rich_text: [{ plain_text: (body as any).rich_text[0].text.content }] });
				return res(200);
			}
			const id = path.split("/pages/")[1];
			if (method === "PATCH") {
				if ((body as any).in_trash) {
					if (pages[id].in_trash) return res(400, { message: "Can't edit block that is archived" });
					pages[id].in_trash = true;
				}
				return res(200);
			}
			return pages[id] ? res(200, pages[id]) : res(404);
		},
	};
	return { api, calls, comments };
}

const notionPage = (id: string, created: string, props: Record<string, any>) => ({
	object: "page",
	id,
	in_trash: false,
	created_time: created,
	properties: props,
});

test("a genuine duplicate: patch, comment, trash; a replay changes nothing", async () => {
	const pages = {
		src: notionPage("src", "2026-12-02T00:00:00Z", {
			Name: { type: "title", title: rt("Lionel Sim") },
			"Primary Email": { type: "email", email: "l@personal.com" },
			"Duplicate of": { type: "relation", relation: [{ id: "tgt" }], has_more: false },
			"Meeting Notes": { type: "relation", relation: [{ id: "m1" }], has_more: false },
		}),
		tgt: notionPage("tgt", "2026-12-01T00:00:00Z", {
			Name: { type: "title", title: rt("Sim Lionel") },
			"Primary Email": { type: "email", email: "l@work.com" },
			"Secondary Email": { type: "multi_select", multi_select: [] },
			"Duplicate of": { type: "relation", relation: [], has_more: false },
			"Meeting Notes": { type: "relation", relation: [{ id: "m0" }], has_more: false },
		}),
	};
	const { api, calls, comments } = fakeNotion(pages);
	const out = await mergeContact(api, "src");
	assert.equal(out.archived, true);
	const patch = calls.find(([m, p]) => m === "PATCH" && p === "/pages/tgt")?.[2];
	assert.deepEqual(patch.properties["Meeting Notes"], { relation: [{ id: "m0" }, { id: "m1" }] });
	assert.deepEqual(patch.properties["Secondary Email"], { multi_select: [{ name: "l@personal.com" }] });
	assert.deepEqual(patch.notifications, { mode: "silent" });
	assert.equal(comments.length, 1);

	// Redelivered webhook: the source is now in the trash, so it's a no-op.
	const again = await mergeContact(api, "src");
	assert.equal(again.skipped, true);
	assert.equal(comments.length, 1);
});

test("an older source is merged but kept, and a dry run writes nothing", async () => {
	const pages = {
		src: notionPage("src", "2026-11-01T00:00:00Z", {
			Name: { type: "title", title: rt("A B") },
			"Duplicate of": { type: "relation", relation: [{ id: "tgt" }], has_more: false },
			Bio: { type: "rich_text", rich_text: rt("hello") },
		}),
		tgt: notionPage("tgt", "2026-12-01T00:00:00Z", {
			Name: { type: "title", title: rt("A B") },
			"Duplicate of": { type: "relation", relation: [], has_more: false },
			Bio: { type: "rich_text", rich_text: [] },
		}),
	};
	const dry = fakeNotion(structuredClone(pages));
	const preview = await mergeContact(dry.api, "src", { dryRun: true });
	assert.equal(preview.wouldArchive, false);
	assert.ok(dry.calls.every(([m]) => m === "GET"));

	const real = fakeNotion(pages);
	const out = await mergeContact(real.api, "src");
	assert.equal(out.archived, false);
	assert.match(String(out.archiveBlockedBy), /OLDER/);
	assert.equal((pages.src as any).in_trash, false);
});

test("payload parsing: empty pings skip, real events carry an id", () => {
	for (const p of [{}, null, "", { querystring: {} }, { name: "", querystring: {} }, '{"name":"","querystring":{}}', { data: {} }, { data: { id: "" } }]) {
		assert.equal(isEmptyPing(p), true, JSON.stringify(p));
	}
	for (const p of [{ foo: "bar" }, { querystring: { a: "1" } }, { flag: false }, { data: { id: "", x: [1] } }]) {
		assert.equal(isEmptyPing(p), false, JSON.stringify(p));
		assert.equal(extractPageId(p), null);
	}
	assert.equal(
		extractPageId({ source: { type: "automation" }, data: { object: "page", id: "21991b0711ac81a6a894000be4a09a67" } }),
		"21991b07-11ac-81a6-a894-000be4a09a67",
	);
});
