import { describe, expect, test } from "vitest";
import {
	type Actor,
	approve,
	beginReview,
	beginVerification,
	claimTask,
	completeTask,
	createPlan,
	createRun,
	type ProjectConfig,
	parseProjectConfig,
	parseRunState,
	planRun,
	recordProof,
	recordReview,
	specify,
	startImplementation,
	ValidationError,
} from "../src/domain.ts";

const actor: Actor = { sessionId: "builder-session", model: "opencode/deepseek-v4-flash-free" };
const reviewer: Actor = { sessionId: "reviewer-session", model: "opencode/x-preview-f-free" };
const timestamp = "2026-08-24T00:00:00.000Z";

const config: ProjectConfig = {
	schemaVersion: 1,
	project: { name: "test", defaultBranch: "main", remote: "origin" },
	gates: [{ id: "test", category: "test", argv: [process.execPath, "--version"], timeoutSeconds: 5 }],
	requiredChecks: ["verify"],
	networkAllowedHosts: ["github.com"],
	harnessSource: { repository: "naoya5/pi", commit: "a".repeat(40) },
};

function implementation() {
	const intake = createRun({
		runId: "feature",
		objective: "observable behavior",
		acceptanceCriteria: ["works end to end"],
		now: timestamp,
	});
	const specified = specify(intake, { artifact: "docs/spec.md", artifactDigest: "spec" }, timestamp);
	const approved = approve(specified, reviewer, "config", timestamp);
	const plan = createPlan({
		artifact: "docs/plan.md",
		artifactDigest: "plan",
		units: [
			{ id: "api", title: "API", dependsOn: [], writeScopes: ["src/api/**"], acceptance: ["request succeeds"] },
			{ id: "ui", title: "UI", dependsOn: ["api"], writeScopes: ["src/ui/**"], acceptance: ["user sees result"] },
		],
	});
	return startImplementation(planRun(approved, plan, "config", timestamp), timestamp);
}

describe("strict boundaries", () => {
	test("rejects unknown config fields", () => {
		expect(() => parseProjectConfig({ ...config, surprise: true })).toThrow(/unknown fields/);
	});

	test("rejects unknown state fields", () => {
		const state = createRun({ runId: "strict", objective: "x", acceptanceCriteria: ["y"], now: timestamp });
		expect(() => parseRunState({ ...state, forged: "PASS" })).toThrow(/unknown fields/);
	});
});

describe("plan DAG", () => {
	test("computes dependency waves", () => {
		const plan = createPlan({
			artifact: "docs/plan.md",
			artifactDigest: "x",
			units: [
				{ id: "a", title: "A", dependsOn: [], writeScopes: ["a/**"], acceptance: ["a"] },
				{ id: "b", title: "B", dependsOn: [], writeScopes: ["b/**"], acceptance: ["b"] },
				{ id: "c", title: "C", dependsOn: ["a", "b"], writeScopes: ["c/**"], acceptance: ["c"] },
			],
		});
		expect(plan.waves).toEqual([["a", "b"], ["c"]]);
	});

	test.each([
		[
			"unknown dependency",
			[{ id: "a", title: "A", dependsOn: ["missing"], writeScopes: ["a/**"], acceptance: ["a"] }],
		],
		[
			"cycle",
			[
				{ id: "a", title: "A", dependsOn: ["b"], writeScopes: ["a/**"], acceptance: ["a"] },
				{ id: "b", title: "B", dependsOn: ["a"], writeScopes: ["b/**"], acceptance: ["b"] },
			],
		],
		[
			"same-wave scope overlap",
			[
				{ id: "a", title: "A", dependsOn: [], writeScopes: ["src/**"], acceptance: ["a"] },
				{ id: "b", title: "B", dependsOn: [], writeScopes: ["src/api/**"], acceptance: ["b"] },
			],
		],
	] satisfies readonly [
		string,
		readonly { id: string; title: string; dependsOn: string[]; writeScopes: string[]; acceptance: string[] }[],
	][])("rejects %s", (_name, units) => {
		expect(() => createPlan({ artifact: "docs/plan.md", artifactDigest: "x", units })).toThrow(ValidationError);
	});
});

describe("separated evaluation", () => {
	test("enforces dependency ownership, scope, freshness, and independent review", () => {
		let state = implementation();
		expect(() => claimTask(state, "ui", actor, timestamp)).toThrow(/blocked/);
		state = claimTask(state, "api", actor, timestamp);
		state = completeTask(state, {
			taskId: "api",
			owner: actor,
			evidence: "API smoke",
			fingerprint: "one",
			now: timestamp,
		});
		state = claimTask(state, "ui", actor, timestamp);
		state = completeTask(state, {
			taskId: "ui",
			owner: actor,
			evidence: "browser smoke",
			fingerprint: "two",
			now: timestamp,
		});
		expect(() =>
			beginVerification(state, { fingerprint: "current", changedPaths: ["outside.txt"], now: timestamp }),
		).toThrow(/outside/);
		state = beginVerification(state, {
			fingerprint: "current",
			changedPaths: ["src/api/route.ts", "src/ui/page.ts"],
			now: timestamp,
		});
		expect(() =>
			recordProof(
				state,
				{
					kind: "e2e",
					surface: "browser",
					evidence: "pass",
					verifier: reviewer,
					at: timestamp,
					fingerprint: "old",
				},
				timestamp,
			),
		).toThrow(/stale/);
		state = recordProof(
			state,
			{
				kind: "e2e",
				surface: "browser",
				evidence: "pass",
				verifier: reviewer,
				at: timestamp,
				fingerprint: "current",
			},
			timestamp,
		);
		state = beginReview(state, timestamp);
		expect(() =>
			recordReview(
				state,
				{
					kind: "quality",
					verdict: "PASS",
					evidence: "self",
					reviewer: actor,
					at: timestamp,
					fingerprint: "current",
				},
				timestamp,
			),
		).toThrow(/own work/);
		expect(() =>
			recordReview(
				state,
				{ kind: "quality", verdict: "PASS", evidence: "stale", reviewer, at: timestamp, fingerprint: "old" },
				timestamp,
			),
		).toThrow(/stale/);
	});
});
