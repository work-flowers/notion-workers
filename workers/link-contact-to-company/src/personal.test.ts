import assert from "node:assert/strict";
import { test } from "node:test";
import { isPersonalDomain } from "./personal.js";

test("personal providers and their regional variants are personal", () => {
	for (const d of ["gmail.com", "me.com", "icloud.com", "hotmail.co.uk", "yahoo.com.sg", "privaterelay.appleid.com"]) {
		assert.ok(isPersonalDomain(d), d);
	}
});

test("a suffix is not a personal provider", () => {
	for (const d of ["acme.com", "income.com.sg", "notgmail.com", "myhotmail.io", "thomsonmedical.com"]) {
		assert.ok(!isPersonalDomain(d), d);
	}
});
