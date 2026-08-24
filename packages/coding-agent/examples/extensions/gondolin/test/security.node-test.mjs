import assert from "node:assert/strict";
import test from "node:test";
import { ALLOWED_HTTP_HOSTS, createSafeRegex, sanitizeGuestEnv, shouldShadowWorkspacePath } from "../security.ts";

test("guest environment excludes credentials and host paths", () => {
	assert.deepEqual(
		sanitizeGuestEnv({
			ANTHROPIC_API_KEY: "secret",
			GH_TOKEN: "secret",
			HOME: "/Users/person",
			PATH: "/host/bin",
			TERM: "xterm-256color",
			CI: "true",
		}),
		{ TERM: "xterm-256color", CI: "true" },
	);
});

test("workspace shadow policy hides state, instructions, and secrets at any depth", () => {
	for (const path of [
		"/.harness/project.json",
		"/src/.pi/settings.json",
		"/.env",
		"/app/.env.production",
		"/.npmrc",
		"/nested/id_ed25519",
		"/certs/release.pem",
		"/.aws/credentials",
	]) {
		assert.equal(shouldShadowWorkspacePath({ op: "open", path }), true, path);
	}
	assert.equal(shouldShadowWorkspacePath({ op: "open", path: "/src/index.ts" }), false);
});

test("egress allowlist is explicit and contains no catch-all", () => {
	assert.ok(ALLOWED_HTTP_HOSTS.includes("github.com"));
	assert.ok(ALLOWED_HTTP_HOSTS.includes("registry.npmjs.org"));
	assert.equal(ALLOWED_HTTP_HOSTS.includes("*"), false);
});

test("regex policy rejects repeating and grouped expressions", () => {
	assert.equal(createSafeRegex("^src/[a-z]?.ts$", false).test("src/a.ts"), true);
	for (const pattern of ["(a+)+$", "a*", "a|b", "a{1,4}", "\\1"]) {
		assert.throws(() => createSafeRegex(pattern, false), /allow|characters/);
	}
});
