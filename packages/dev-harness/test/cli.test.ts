import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { assertSafeGate, runGate } from "../src/cli.ts";
import type { CommandGate } from "../src/domain.ts";

const roots: string[] = [];

function gate(argv: readonly [string, ...string[]], timeoutSeconds = 5): CommandGate {
	return { id: "gate", category: "test", argv, timeoutSeconds };
}

afterEach(async () => {
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("supply-chain command policy", () => {
	test("accepts installs only with lifecycle scripts disabled", () => {
		expect(() => assertSafeGate(gate(["npm", "ci", "--ignore-scripts"]))).not.toThrow();
		expect(() => assertSafeGate(gate(["npm", "ci"]))).toThrow(/lifecycle scripts/);
		expect(() => assertSafeGate(gate(["npm", "rebuild", "esbuild"]))).toThrow(/lifecycle scripts/);
		expect(() => assertSafeGate(gate(["npx", "some-tool"]))).toThrow(/dynamic package runner/);
	});
});

describe("argv execution", () => {
	test("uses a minimal environment and propagates exit status", async () => {
		const root = await mkdtemp(join(tmpdir(), "pi-harness-cli-"));
		roots.push(root);
		const noSecret = await runGate(
			gate([process.execPath, "-e", "process.exit(process.env.HARNESS_TEST_SECRET ? 9 : 0)"]),
			root,
			{ ...process.env, HARNESS_TEST_SECRET: "must-not-leak" },
		);
		expect(noSecret.status).toBe("passed");
		const failed = await runGate(gate([process.execPath, "-e", "process.exit(7)"]), root);
		expect(failed).toMatchObject({ status: "failed", exitCode: 7 });
	});

	test("kills timed-out gates", async () => {
		const root = await mkdtemp(join(tmpdir(), "pi-harness-cli-timeout-"));
		roots.push(root);
		const result = await runGate(gate([process.execPath, "-e", "setInterval(() => {}, 1000)"], 1), root);
		expect(result.status).toBe("timed-out");
	});
});
