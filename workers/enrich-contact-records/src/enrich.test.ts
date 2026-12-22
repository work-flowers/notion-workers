import assert from "node:assert/strict";
import { test } from "node:test";
import { contactFromPage } from "./contact.js";
import { enrichContact, type Deps } from "./enrich.js";
import { companyKeys, pickNameSearchHit } from "./namesearch.js";
import type { NotionApi, NotionResponse } from "./notion.js";
import type { HttpResult, Sources } from "./sources.js";
import { extractClickerId } from "./payload.js";
import { matchName, notesRichText } from "./rules.js";

// --- Fixtures ----------------------------------------------------------------
// Row shapes trimmed from the Zap's live captures (HarvestAPI find_profile
// 2026-10-07, Apollo people/match 2026-11-03).

const PAGE = "11111111-2222-3333-4444-555555555555";
const BOT = "bbbbbbbb-0000-0000-0000-000000000000";
const PERSON = "aaaaaaaa-0000-0000-0000-000000000000";
const LI = "https://www.linkedin.com/in/alice-peng";
const PHOTO = "https://media.licdn.com/dms/image/v2/abc/profile-displayphoto?e=1&t=x";

const rt = (s: string) => (s ? [{ plain_text: s }] : []);

function page(over: Record<string, any> = {}, meta: Record<string, any> = {}) {
	const p: Record<string, any> = {
		Name: { title: rt("Alice SY Peng (彭思瑀)") },
		"First Name": { rich_text: [] },
		"Last Name": { rich_text: [] },
		"Primary Email": { email: "alice@gmail.com" },
		Linkedin: { url: LI },
		"Secondary Email": { multi_select: [] },
		"Primary Phone": { phone_number: null },
		Domain: { rollup: { type: "array", array: [{ type: "url", url: "https://www.moxa.com" }] } },
		"Company Name": { rollup: { type: "array", array: [{ type: "title", title: rt("Moxa Inc.") }] } },
		"Last Enriched": { date: null },
		"Job Title": { rich_text: [] },
		Bio: { rich_text: [] },
		City: { select: null },
		Country: { select: null },
		...over,
	};
	return {
		object: "page",
		id: PAGE,
		in_trash: false,
		last_edited_by: { id: PERSON },
		last_edited_time: "2026-12-14T01:00:00.000Z",
		properties: p,
		...meta,
	};
}

function harvestProfile(over: Record<string, any> = {}) {
	return {
		firstName: "Alice",
		lastName: "Peng, MBA",
		linkedinUrl: LI,
		currentJobTitle: "Head of Ops",
		about: "Ops person.",
		location: { parsed: { city: "Taipei", country: "Taiwan, Province of China" } },
		experience: [{ endDate: { text: "Present" }, companyName: "Moxa", company: { website: "https://moxa.com" } }],
		emails: [{ email: "alice.peng@moxa.com", deliverable: true, status: "valid" }],
		photo: PHOTO,
		...over,
	};
}

const ok = (json: any, status = 200): HttpResult => ({ status, ok: status < 300, json, text: JSON.stringify(json) });

interface Harness {
	deps: Deps;
	calls: { kind: string; arg: any }[];
	patches: () => any[];
}

function harness(opts: {
	page?: any;
	harvest?: (url: string) => HttpResult;
	search?: (p: any) => HttpResult;
	apollo?: (body: any) => HttpResult;
	upload?: { content_type?: string; content_length?: number; status?: string };
	patch?: (body: any) => { json: any; status: number } | null;
}): Harness {
	const calls: { kind: string; arg: any }[] = [];
	const notion: NotionApi = {
		async request(method, path, body): Promise<NotionResponse> {
			calls.push({ kind: `notion ${method} ${path}`, arg: structuredClone(body) });
			const r = (json: any, status = 200) => ({ status, ok: status < 300, json, text: JSON.stringify(json) });
			if (method === "GET" && path.startsWith("/pages/")) return r(opts.page ?? page());
			if (method === "POST" && path === "/file_uploads") return r({ id: "upl_1", status: "pending" });
			if (method === "GET" && path.startsWith("/file_uploads/")) {
				return r({
					id: "upl_1",
					status: opts.upload?.status ?? "uploaded",
					content_type: opts.upload?.content_type ?? "image/jpeg",
					content_length: opts.upload?.content_length ?? 50_000,
				});
			}
			const refused = method === "PATCH" ? opts.patch?.(body) : null;
			if (refused) return r(refused.json, refused.status);
			if (method === "PATCH") return r({ object: "page", id: PAGE });
			return r({}, 404);
		},
	};
	const sources: Sources = {
		async harvestProfile(url) {
			calls.push({ kind: "harvest", arg: url });
			return opts.harvest ? opts.harvest(url) : ok({ element: harvestProfile() });
		},
		async harvestSearch(p) {
			calls.push({ kind: "search", arg: p });
			return opts.search ? opts.search(p) : ok({ elements: [] });
		},
		async apolloMatch(body) {
			calls.push({ kind: "apollo", arg: body });
			return opts.apollo ? opts.apollo(body) : ok({ person: null });
		},
	};
	const deps: Deps = {
		notion,
		sources,
		now: () => "2026-12-14T02:00:00.000Z",
		sleep: async () => {},
		botUserId: async () => BOT,
		log: () => {},
	};
	return {
		deps,
		calls,
		patches: () => calls.filter((c) => c.kind.startsWith("notion PATCH")).map((c) => c.arg),
	};
}

const kinds = (h: Harness, k: string) => h.calls.filter((c) => c.kind === k);
const notesText = (patch: any) =>
	(patch?.properties?.["Enrichment Notes"]?.rich_text ?? []).map((s: any) => s.text?.content ?? "@").join("");
const auto = { pressedByUser: false, dryRun: false };
const button = { pressedByUser: true, dryRun: false };

// --- Pure helpers -----------------------------------------------------------------

test("matchName drops the alternate-script aside and title initials", () => {
	assert.deepEqual(matchName("Alice", "SY Peng (彭思瑀)", true), { firstName: "Alice", lastName: "Peng" });
	assert.deepEqual(matchName("Alice", "SY Peng", false), { firstName: "Alice", lastName: "SY Peng" });
});

test("contactFromPage reads the REST page: title split, rollups, domain", () => {
	const c = contactFromPage(page(), false);
	assert.deepEqual([c.firstName, c.lastName, c.matchFirstName, c.matchLastName], ["Alice", "SY Peng (彭思瑀)", "Alice", "Peng"]);
	assert.equal(c.domain, "moxa.com");
	assert.equal(c.companyName, "Moxa Inc.");
	assert.equal(c.lastEditedBy, PERSON);
});

test("the template's own title is not a name", () => {
	const c = contactFromPage(page({ Name: { title: rt("New Contact ") } }), false);
	assert.deepEqual([c.firstName, c.lastName], ["", ""]);
});

test("no company rollup: domain falls back to a work Primary's host", () => {
	const c = contactFromPage(
		page({ Domain: { rollup: { array: [] } }, "Primary Email": { email: "a@acme.io" } }),
		false,
	);
	assert.equal(c.domain, "acme.io");
});

test("notes turn URLs into links", () => {
	const segs = notesRichText("See https://www.linkedin.com/in/x, https://www.linkedin.com/in/y (paste).") as any[];
	assert.deepEqual(
		segs.filter((s) => s.text.link).map((s) => s.text.link.url),
		["https://www.linkedin.com/in/x", "https://www.linkedin.com/in/y"],
	);
	assert.equal(segs.map((s) => s.text.content).join(""), "See https://www.linkedin.com/in/x, https://www.linkedin.com/in/y (paste).");
});

// --- The chain ----------------------------------------------------------------------

test("HarvestAPI verified email: Apollo skipped, one silent PATCH with photo", async () => {
	const h = harness({});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(kinds(h, "apollo").length, 0);
	assert.equal(out.source, "harvestapi");
	const [patch] = h.patches();
	assert.equal(h.patches().length, 1);
	assert.deepEqual(patch.notifications, { mode: "silent" });
	// Gmail Primary + corporate address found -> promote.
	assert.equal(patch.properties["Primary Email"].email, "alice.peng@moxa.com");
	assert.deepEqual(patch.properties["Secondary Email"].multi_select, [{ name: "alice@gmail.com" }]);
	assert.equal(patch.properties["Country"].select.name, "Taiwan");
	assert.equal(patch.properties["Last Name"].rich_text[0].text.content, "SY Peng (彭思瑀)");
	assert.equal(patch.properties["Linkedin"], undefined, "same slug is not rewritten");
	assert.equal(patch.icon.file_upload.id, "upl_1");
	assert.equal(patch.cover.file_upload.id, "upl_1");
	assert.match(notesText(patch), /^2026-12-14: Contact enriched via HarvestAPI/);
});

test("profile without email: Apollo asked, its corroborated address merged", async () => {
	const h = harness({
		harvest: () => ok({ element: harvestProfile({ emails: [] }) }),
		apollo: () =>
			ok({
				person: {
					first_name: "Alice",
					last_name: "Peng",
					email: "a.peng@moxa.com",
					email_status: "verified",
					organization: { primary_domain: "moxa.com" },
				},
			}),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.deepEqual([out.source, out.emailSource], ["harvestapi", "apollo"]);
	assert.equal(h.patches()[0].properties["Primary Email"].email, "a.peng@moxa.com");
	assert.equal(kinds(h, "apollo")[0]!.arg.linkedin_url, LI);
});

test("work Primary and no HarvestAPI email: Apollo not asked", async () => {
	const h = harness({
		page: page({ "Primary Email": { email: "alice@moxa.com" } }),
		harvest: () => ok({ element: harvestProfile({ emails: [] }) }),
	});
	await enrichContact(h.deps, PAGE, auto);
	assert.equal(kinds(h, "apollo").length, 0);
});

test("uncorroborated Apollo match: no URL, no photo, address to Path U", async () => {
	const h = harness({
		page: page({ Linkedin: { url: null }, Domain: { rollup: { array: [] } }, "Company Name": { rollup: { array: [] } } }),
		apollo: () =>
			ok({
				person: {
					first_name: "Grace",
					email: "grace@leaps.sg",
					email_status: "verified",
					linkedin_url: "https://www.linkedin.com/in/someone-else",
					photo_url: PHOTO,
					title: "CEO",
					organization: { primary_domain: "leaps.sg" },
				},
			}),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(kinds(h, "harvest").length, 0, "no handoff");
	assert.equal(out.emailPath, "unverified-email");
	const patch = h.patches()[0];
	assert.equal(patch.properties["Primary Email"], undefined);
	assert.equal(patch.properties["Linkedin"], undefined);
	assert.equal(patch.icon, undefined);
	assert.match(notesText(patch), /Email grace@leaps\.sg NOT written/);
});

test("handoff: Apollo's corroborated URL is read by HarvestAPI and written", async () => {
	const h = harness({
		page: page({ Linkedin: { url: null } }),
		apollo: () =>
			ok({
				person: {
					first_name: "Alice",
					email: "alice@gmail.com",
					email_status: "verified",
					linkedin_url: "http://linkedin.com/in/alice-peng/",
				},
			}),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(out.linkedinViaApollo, true);
	assert.equal(kinds(h, "search").length, 0, "no name search once a URL is known");
	assert.equal(h.patches()[0].properties["Linkedin"].url, LI);
});

// --- Skips ----------------------------------------------------------------------------

test("own-write echo is skipped before any lookup", async () => {
	const h = harness({
		page: page(
			{ "Last Enriched": { date: { start: "2026-12-14T01:59:00.000Z" } } },
			{ last_edited_by: { id: BOT }, last_edited_time: "2026-12-14T02:00:00.000Z" },
		),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(out.skipped, "own-write-echo");
	assert.equal(h.calls.filter((c) => !c.kind.startsWith("notion GET")).length, 0);
});

test("the same shape from a button press is not skipped", async () => {
	const h = harness({
		page: page(
			{ "Last Enriched": { date: { start: "2026-12-14T01:59:00.000Z" } } },
			{ last_edited_by: { id: BOT }, last_edited_time: "2026-12-14T02:00:00.000Z" },
		),
	});
	const out = await enrichContact(h.deps, PAGE, button);
	assert.equal(out.enriched, true);
});

test("no email and no LinkedIn: automatic run skipped, button runs", async () => {
	const p = page({ "Primary Email": { email: null }, Linkedin: { url: null } });
	const a = harness({ page: p });
	assert.equal((await enrichContact(a.deps, PAGE, auto)).skipped, "no-email-or-linkedin");
	assert.equal(a.calls.length, 1);
	const b = harness({ page: p });
	await enrichContact(b.deps, PAGE, button);
	assert.equal(kinds(b, "apollo").length, 1);
});

test("a trashed contact is skipped", async () => {
	const h = harness({ page: page({}, { in_trash: true }) });
	assert.equal((await enrichContact(h.deps, PAGE, auto)).skipped, "in-trash");
});

test("nothing new on an automatic run: no write", async () => {
	const h = harness({
		page: page({
			"Primary Email": { email: "alice.peng@moxa.com" },
			"First Name": { rich_text: rt("Alice") },
			"Last Name": { rich_text: rt("Peng") },
			Name: { title: rt("Alice Peng") },
			"Job Title": { rich_text: rt("Head of Ops") },
			Bio: { rich_text: rt("Ops person.") },
			City: { select: { name: "Taipei" } },
			Country: { select: { name: "Taiwan" } },
		}),
		harvest: () => ok({ element: harvestProfile({ photo: null }) }),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(out.pageWritten, false);
	assert.equal(h.patches().length, 0);
});

test("LinkedIn's silhouette is filtered by host; an SVG import is not attached", async () => {
	const a = harness({
		harvest: () => ok({ element: harvestProfile({ photo: "https://static.licdn.com/aero-v1/sc/h/9c8p" }) }),
	});
	await enrichContact(a.deps, PAGE, auto);
	assert.equal(a.calls.some((c) => c.kind.includes("file_uploads")), false);
	const b = harness({ upload: { content_type: "image/svg+xml", content_length: 489 } });
	const out = await enrichContact(b.deps, PAGE, auto);
	assert.equal(out.iconUpdated, false);
	assert.equal(b.patches()[0].icon, undefined);
});

test("HarvestAPI error falls through to Apollo, and is named in the notes", async () => {
	const h = harness({
		harvest: () => ok({ error: "boom" }, 502),
		apollo: () => ok({ person: { first_name: "Alice", title: "Ops", linkedin_url: LI } }),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(out.source, "apollo");
	assert.match(notesText(h.patches()[0]), /HarvestAPI: HTTP 502/);
});

// --- LinkedIn name search --------------------------------------------------------------

const noUrlPage = () => page({ Linkedin: { url: null }, "Primary Email": { email: "alice@moxa.com" } });
const hit = (slug: string, name: string, position: string) => ({
	name,
	position,
	linkedinUrl: `https://www.linkedin.com/in/${slug}`,
});

test("companyKeys: legal forms dropped, domain label added", () => {
	assert.deepEqual(companyKeys("Moxa Inc.", "moxa.com"), [["moxa"]]);
	assert.deepEqual(companyKeys("Work Flowers Pte Ltd", "work.flowers"), [["work", "flowers"]]);
	assert.deepEqual(companyKeys("", "acme.io"), [["acme"]]);
});

test("pickNameSearchHit: one at the company wins; else up to 3 candidates", () => {
	const keys = companyKeys("Moxa Inc.", "moxa.com");
	const one = pickNameSearchHit(
		[hit("a1", "Alice Peng", "Head of Ops at Moxa"), hit("a2", "Alice Peng", "Engineer at Acme"), { name: "LinkedIn Member" }],
		"Alice",
		"Peng",
		keys,
	);
	assert.equal(one.match, "https://www.linkedin.com/in/a1");
	const many = pickNameSearchHit(
		[hit("a1", "Alice Peng", "Moxa"), hit("a2", "Alice Peng", "Moxa Taiwan"), hit("a3", "Alice Peng", "Acme"), hit("a4", "Bob Peng", "Moxa")],
		"Alice",
		"Peng",
		keys,
	);
	assert.equal(many.match, "");
	assert.deepEqual(many.candidates, [
		"https://www.linkedin.com/in/a1",
		"https://www.linkedin.com/in/a2",
		"https://www.linkedin.com/in/a3",
	]);
});

test("name search: one confirmed match is written and enriched in the same run", async () => {
	const h = harness({
		page: noUrlPage(),
		apollo: () => ok({ person: { first_name: "Alice", email: "alice@moxa.com", email_status: "verified" } }),
		search: () => ok({ elements: [hit("alice-peng", "Alice Peng", "Head of Ops at Moxa")] }),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.deepEqual(kinds(h, "search")[0]!.arg, { firstName: "Alice", lastName: "Peng", company: "Moxa Inc." });
	assert.equal(out.linkedinViaNameSearch, true);
	assert.equal(kinds(h, "harvest")[0]!.arg, "https://www.linkedin.com/in/alice-peng");
	const patch = h.patches()[0];
	assert.equal(patch.properties["Linkedin"].url, LI);
	assert.equal(patch.properties["Job Title"].rich_text[0].text.content, "Head of Ops");
	assert.match(notesText(patch), /found by name search/);
});

test("name search: a match whose profile works elsewhere is only a candidate", async () => {
	const h = harness({
		page: noUrlPage(),
		search: () => ok({ elements: [hit("alice-peng", "Alice Peng", "Moxa")] }),
		harvest: () =>
			ok({
				element: harvestProfile({
					emails: [],
					experience: [{ endDate: { text: "Present" }, companyName: "Acme", company: { website: "acme.io" } }],
					currentJobTitle: "CFO",
				}),
			}),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(out.enriched, false);
	const patch = h.patches()[0];
	assert.equal(patch.properties["Linkedin"], undefined);
	assert.deepEqual(out.linkedinCandidates, ["https://www.linkedin.com/in/alice-peng"]);
	assert.match(notesText(patch), /Possible LinkedIn profiles: https:\/\/www\.linkedin\.com\/in\/alice-peng/);
	assert.equal(patch.properties["Last Enriched"], undefined);
});

test("name search: several at the company go to the notes as links, nothing else written", async () => {
	const h = harness({
		page: noUrlPage(),
		search: () => ok({ elements: [hit("a1", "Alice Peng", "Moxa"), hit("a2", "Alice Peng", "Moxa")] }),
	});
	const out = await enrichContact(h.deps, PAGE, auto);
	assert.equal(kinds(h, "harvest").length, 0);
	assert.deepEqual(out.linkedinCandidates, ["https://www.linkedin.com/in/a1", "https://www.linkedin.com/in/a2"]);
	const links = (h.patches()[0].properties["Enrichment Notes"].rich_text as any[]).filter((s) => s.text.link);
	assert.equal(links.length, 2);
});

test("name search not tried without a company", async () => {
	const h = harness({
		page: page({
			Linkedin: { url: null },
			"Primary Email": { email: "alice@gmail.com" },
			Domain: { rollup: { array: [] } },
			"Company Name": { rollup: { array: [] } },
		}),
	});
	await enrichContact(h.deps, PAGE, auto);
	assert.equal(kinds(h, "search").length, 0);
});

// --- Dry run ----------------------------------------------------------------------------

test("dry run looks everything up and writes nothing", async () => {
	const h = harness({});
	const out = await enrichContact(h.deps, PAGE, { pressedByUser: true, dryRun: true });
	assert.equal(out.dryRun, true);
	assert.equal(h.patches().length, 0);
	assert.equal(h.calls.some((c) => c.kind.includes("file_uploads")), false);
	assert.equal(out.photoToImport, PHOTO);
	assert.equal((out.plannedPatch as any).properties["Primary Email"].email, "alice.peng@moxa.com");
});

test("harvestJobTitle falls back from currentJobTitle to the raw REST shapes", async () => {
	const { harvestJobTitle } = await import("./rules.js");
	assert.equal(harvestJobTitle({ currentJobTitle: "CTO" }), "CTO");
	assert.equal(harvestJobTitle({ currentPosition: [{ position: "Head of Ops" }] }), "Head of Ops");
	assert.equal(
		harvestJobTitle({
			experience: [
				{ position: "Old", endDate: { text: "2020" } },
				{ position: "Regional Channel Manager, APJ", endDate: { text: "Present" } },
			],
		}),
		"Regional Channel Manager, APJ",
	);
	assert.equal(harvestJobTitle({}), "");
});

test("harvestEmployerDomain falls back to the raw REST companyWebsites", async () => {
	const { harvestEmployerDomain } = await import("./rules.js");
	assert.equal(harvestEmployerDomain({ experience: [{ company: { website: "https://www.vanta.com" } }] }), "vanta.com");
	assert.equal(harvestEmployerDomain({ experience: [{ position: "x" }], companyWebsites: ["https://vanta.com/"] }), "vanta.com");
	assert.equal(harvestEmployerDomain({ companyWebsites: [{ url: "http://www.vanta.com" }] }), "vanta.com");
	assert.equal(harvestEmployerDomain({}), "");
});

// --- The @mention of whoever pressed the button -------------------------------------

const clicked = { ...button, clickedBy: PERSON };
const MENTION = { type: "mention", mention: { type: "user", user: { id: PERSON } } };
const hasMention = (body: any) =>
	(body.properties["Enrichment Notes"]?.rich_text ?? []).some((s: any) => s.type === "mention");

test("extractClickerId reads source.user_id, and only a real id", () => {
	assert.equal(extractClickerId({ source: { user_id: PERSON }, data: { id: PAGE } }), PERSON);
	assert.equal(extractClickerId(JSON.stringify({ source: { user_id: PERSON.replace(/-/g, "") } })), PERSON);
	for (const b of [null, "", "x", {}, { source: {} }, { source: { user_id: "" } }, { source: { user_id: 7 } }]) {
		assert.equal(extractClickerId(b), null);
	}
});

test("button press: the notes open with a mention, and the write may notify", async () => {
	const h = harness({});
	await enrichContact(h.deps, PAGE, clicked);
	const [patch] = h.patches();
	assert.deepEqual(patch.properties["Enrichment Notes"].rich_text[0], MENTION);
	assert.match(notesText(patch), /^@ 2026-12-14: Contact enriched via HarvestAPI/);
	assert.deepEqual(patch.notifications, { mode: "default" });
});

test("button press that finds nothing also mentions the clicker", async () => {
	const h = harness({ harvest: () => ok({}, 404) });
	await enrichContact(h.deps, PAGE, clicked);
	assert.match(notesText(h.patches()[0]), /^@ 2026-12-14: Enrichment skipped/);
});

test("no clicker in the payload: no mention, still silent", async () => {
	const h = harness({});
	await enrichContact(h.deps, PAGE, button);
	assert.equal(hasMention(h.patches()[0]), false);
	assert.deepEqual(h.patches()[0].notifications, { mode: "silent" });
});

test("a rejected mention costs only the mention", async () => {
	for (const status of [400, 404]) {
		const h = harness({
			patch: (b) => (hasMention(b) ? { status, json: { message: "Could not find user with ID" } } : null),
		});
		await enrichContact(h.deps, PAGE, clicked);
		const [first, second, ...rest] = h.patches();
		assert.equal(rest.length, 0);
		assert.match(notesText(second), /^2026-12-14: Contact enriched/);
		assert.deepEqual(second.notifications, { mode: "silent" });
		assert.deepEqual(second.icon, first.icon);
		assert.equal(second.properties["Primary Email"].email, "alice.peng@moxa.com");
	}
});

test("a write that keeps failing without the mention still throws", async () => {
	const h = harness({ patch: () => ({ status: 400, json: { message: "nope" } }) });
	await assert.rejects(enrichContact(h.deps, PAGE, clicked), /PATCH failed/);
	assert.equal(h.patches().length, 2);
});
