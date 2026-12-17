import assert from "node:assert/strict";
import { test } from "node:test";
import {
	isRoleAddress,
	websiteMatchesDomain,
	businessDomain,
	contactName,
	isBlocked,
	isClosedDeal,
	mergeIds,
	normalizeId,
	parseAddress,
	parseAddresses,
	splitName,
} from "./link.js";

test("parseAddress reads bare, named, quoted and escaped forms", () => {
	assert.deepEqual(parseAddress("Jane@Acme.com"), { email: "jane@acme.com" });
	assert.deepEqual(parseAddress("Jane Doe <jane@acme.com>"), { email: "jane@acme.com", name: "Jane Doe" });
	assert.deepEqual(parseAddress('"Doe, Jane" <jane@acme.com>'), { email: "jane@acme.com", name: "Doe, Jane" });
	assert.deepEqual(parseAddress("Faizal Kamal \\<faizal\\_kamal@ntuc.org.sg\\>"), {
		email: "faizal_kamal@ntuc.org.sg",
		name: "Faizal Kamal",
	});
	assert.equal(parseAddress("no address here"), null);
});

test("a display name that echoes the mailbox is dropped", () => {
	assert.deepEqual(parseAddress("support <support@vendor.io>"), { email: "support@vendor.io" });
	assert.deepEqual(parseAddress("jane@acme.com <jane@acme.com>"), { email: "jane@acme.com" });
});

test("parseAddresses splits lists, keeps quoted commas and dedupes", () => {
	const out = parseAddresses(['a@x.com, "Doe, B" <b@y.com>', "A Person <A@x.com>", null]);
	assert.deepEqual(out, [
		{ email: "a@x.com", name: "A Person" },
		{ email: "b@y.com", name: "Doe, B" },
	]);
});

test("blocklist matches exact addresses and substrings", () => {
	const bl = { exact: new Set(["meeting.room@knoxxfoods.com"]), substrings: ["billing", "@zapiermail.com"] };
	assert.equal(isBlocked("Meeting.Room@knoxxfoods.com", bl), true);
	assert.equal(isBlocked("billing@vendor.io", bl), true);
	assert.equal(isBlocked("x@zapiermail.com", bl), true);
	assert.equal(isBlocked("jane@acme.com", bl), false);
});

test("businessDomain skips personal providers like link-contact-to-company", () => {
	assert.equal(businessDomain("jane@acme.com"), "acme.com");
	assert.equal(businessDomain("jane@gmail.com"), "");
	assert.equal(businessDomain("jane@hotmail.co.uk"), "");
	assert.equal(businessDomain("x@privaterelay.appleid.com"), "");
});

test("closed deal statuses", () => {
	assert.equal(isClosedDeal("Closed Won"), true);
	assert.equal(isClosedDeal("declined"), true);
	assert.equal(isClosedDeal("Proposal"), false);
	assert.equal(isClosedDeal(null), false);
});

test("mergeIds keeps existing links and counts only new ones", () => {
	const a = "2a191b0711ac80c7bfeadc70bf273da8";
	const b = "2b191b07-11ac-80c7-bfea-dc70bf273da8";
	const r = mergeIds([a], [normalizeId(a)!, b, "junk"]);
	assert.deepEqual(r.ids, [normalizeId(a), b]);
	assert.equal(r.added, 1);
});

test("contactName prefers the agent's name, then the header's, never a mailbox echo", () => {
	assert.equal(contactName("jane@acme.com", "Jane Doe", "J D"), "Jane Doe");
	assert.equal(contactName("jane@acme.com", null, "Jane Header"), "Jane Header");
	assert.equal(contactName("jane@acme.com", "jane", undefined), undefined);
	assert.equal(contactName("jane@acme.com", null, undefined), undefined);
});

test("splitName", () => {
	assert.deepEqual(splitName("Jane van Doe"), { first: "Jane", last: "van Doe" });
	assert.deepEqual(splitName("Doe, Jane"), { first: "Jane", last: "Doe" });
});

test("isRoleAddress", () => {
	assert.equal(isRoleAddress("hello@cal.com"), true);
	assert.equal(isRoleAddress("No-Reply@x.io"), true);
	assert.equal(isRoleAddress("support+tickets@x.io"), true);
	assert.equal(isRoleAddress("bailey@cal.com"), false);
	assert.equal(isRoleAddress("othello@x.io"), false);
});

test("websiteMatchesDomain", () => {
	assert.equal(websiteMatchesDomain("https://www.thomsonmedical.com", "cal.com"), false);
	assert.equal(websiteMatchesDomain("https://cal.com/", "cal.com"), true);
	assert.equal(websiteMatchesDomain("app.cal.com", "cal.com"), true);
	assert.equal(websiteMatchesDomain("http://www.Cal.com:443/x", "cal.com"), true);
	assert.equal(websiteMatchesDomain(null, "cal.com"), false);
});
