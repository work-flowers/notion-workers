import assert from "node:assert/strict";
import { test } from "node:test";
import { websiteHost, websiteLookupTerms, websiteMatchesDomain, websiteMatchRank } from "./domains";

test("websiteHost strips scheme, www, port, path", () => {
	assert.equal(websiteHost("https://www.Acme.com/about?x=1#y"), "acme.com");
	assert.equal(websiteHost("acme.com/about"), "acme.com");
	assert.equal(websiteHost("http://acme.com:8080"), "acme.com");
	assert.equal(websiteHost("www.acme.com"), "acme.com");
	assert.equal(websiteHost(""), "");
	assert.equal(websiteHost(null), "");
});

test("same domain matches whatever the scheme or www", () => {
	for (const w of ["acme.com", "https://acme.com", "http://www.acme.com/", "https://www.acme.com/en"]) {
		assert.ok(websiteMatchesDomain(w, "acme.com"), w);
	}
});

test("subdomains match in either direction", () => {
	assert.ok(websiteMatchesDomain("https://eu.acme.com", "acme.com"));
	assert.ok(websiteMatchesDomain("https://acme.com", "mail.acme.com"));
	assert.ok(websiteMatchesDomain("https://acme.co.uk", "mail.acme.co.uk"));
});

test("a bare suffix is not a match (the cal.com / thomsonmedical.com bug)", () => {
	assert.ok(!websiteMatchesDomain("https://www.thomsonmedical.com", "cal.com"));
	assert.ok(!websiteMatchesDomain("https://notacme.com", "acme.com"));
	assert.ok(!websiteMatchesDomain("https://acme.com.evil.io", "acme.com"));
	assert.ok(!websiteMatchesDomain("https://acme.com", "acme.co"));
});

test("degenerate hosts never match", () => {
	assert.ok(!websiteMatchesDomain("https://com", "acme.com"));
	assert.ok(!websiteMatchesDomain("", "acme.com"));
	assert.ok(!websiteMatchesDomain("acme.com", ""));
});

test("lookup terms cover the domain and its parents", () => {
	assert.deepEqual(websiteLookupTerms("mail.eu.acme.com"), ["mail.eu.acme.com", "eu.acme.com", "acme.com"]);
	assert.deepEqual(websiteLookupTerms("acme.com"), ["acme.com"]);
});

test("rank prefers the same host", () => {
	assert.equal(websiteMatchRank("https://www.acme.com", "acme.com"), 0);
	assert.equal(websiteMatchRank("https://eu.acme.com", "acme.com"), 1);
	assert.equal(websiteMatchRank("https://acme.com", "mail.acme.com"), 2);
});
