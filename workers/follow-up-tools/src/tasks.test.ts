import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTask } from "./tasks.js";

const page = (assignee: unknown) => ({
	id: "11111111-1111-1111-1111-111111111111",
	url: "https://www.notion.so/x",
	properties: { Assignee: { people: assignee ? [assignee] : [] } },
});

test("assignee: name, then email, then id (name can be null or blank)", () => {
	const person = { object: "user", id: "u1", person: { email: "a@b.co" } };
	assert.equal(parseTask(page({ ...person, name: "Dennis" })).assignee, "Dennis");
	assert.equal(parseTask(page({ ...person, name: null })).assignee, "a@b.co");
	assert.equal(parseTask(page({ ...person, name: "" })).assignee, "a@b.co");
	assert.equal(parseTask(page({ object: "user", id: "u1", name: null })).assignee, "u1");
	assert.equal(parseTask(page(null)).assignee, null);
});
