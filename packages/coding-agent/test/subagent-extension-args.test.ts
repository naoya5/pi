import { describe, expect, test } from "vitest";
import { collectExplicitExtensionArgs } from "../examples/extensions/subagent/index.ts";

describe("subagent child resource isolation", () => {
	test("propagates explicit extensions exactly once", () => {
		expect(
			collectExplicitExtensionArgs([
				"pi",
				"--no-extensions",
				"-e",
				"/harness.ts",
				"--extension",
				"/sandbox.ts",
				"-e",
				"/harness.ts",
			]),
		).toEqual(["-e", "/harness.ts", "-e", "/sandbox.ts"]);
	});

	test("ignores incomplete and unrelated arguments", () => {
		expect(collectExplicitExtensionArgs(["pi", "--model", "opencode/x-preview-f-free", "-e"])).toEqual([]);
	});
});
