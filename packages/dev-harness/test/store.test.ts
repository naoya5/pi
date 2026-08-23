import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { type Actor, addDecision, createRun, type ProjectConfig } from "../src/domain.ts";
import { HarnessStore, workspaceFingerprint } from "../src/store.ts";

const roots: string[] = [];
const identity: Actor = { sessionId: "session", model: "opencode/x-preview-f-free" };
const timestamp = "2026-08-24T00:00:00.000Z";
const config: ProjectConfig = {
	schemaVersion: 1,
	project: { name: "store-test", defaultBranch: "main", remote: "origin" },
	gates: [{ id: "test", category: "test", argv: [process.execPath, "--version"], timeoutSeconds: 5 }],
	requiredChecks: ["verify"],
	networkAllowedHosts: ["github.com"],
	harnessSource: { repository: "naoya5/pi", commit: "a".repeat(40) },
};

async function repository(): Promise<{ root: string; store: HarnessStore }> {
	const root = await mkdtemp(join(tmpdir(), "pi-harness-store-"));
	roots.push(root);
	execFileSync("git", ["init", "-b", "main"], { cwd: root });
	execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
	execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
	await writeFile(join(root, "tracked.txt"), "one\n");
	execFileSync("git", ["add", "tracked.txt"], { cwd: root });
	execFileSync("git", ["commit", "-m", "initial"], { cwd: root });
	process.env.PI_HARNESS_HOME = join(root, ".host-identity");
	const store = await HarnessStore.open(root);
	await store.initializeProject(config);
	return { root, store };
}

afterEach(async () => {
	delete process.env.PI_HARNESS_HOME;
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("signed journal", () => {
	test("round-trips multiple independently anchored runs", async () => {
		const { store } = await repository();
		for (const runId of ["one", "two"]) {
			await store.createRun(
				createRun({ runId, objective: runId, acceptanceCriteria: ["accepted"], now: timestamp }),
				identity,
			);
			await store.mutateRun(runId, "decision", identity, (state) =>
				addDecision(
					state,
					{
						at: timestamp,
						phase: state.stage.kind,
						decision: "keep",
						why: "evidence",
						evidence: "test",
						result: "done",
					},
					timestamp,
				),
			);
			expect((await store.verifyRun(runId)).entries).toBe(2);
		}
	});

	test("recovers a damaged state cache from the signed journal", async () => {
		const { root, store } = await repository();
		await store.createRun(
			createRun({ runId: "recover", objective: "recover", acceptanceCriteria: ["accepted"], now: timestamp }),
			identity,
		);
		await writeFile(join(root, ".harness", "runs", "recover", "state.json"), "{broken\n");
		expect((await store.loadRun("recover")).runId).toBe("recover");
	});

	test("rejects journal tampering and rollback", async () => {
		const { root, store } = await repository();
		await store.createRun(
			createRun({ runId: "tamper", objective: "tamper", acceptanceCriteria: ["accepted"], now: timestamp }),
			identity,
		);
		await store.mutateRun("tamper", "decision", identity, (state) =>
			addDecision(
				state,
				{ at: timestamp, phase: state.stage.kind, decision: "x", why: "y", evidence: "z", result: "r" },
				timestamp,
			),
		);
		const journalPath = join(root, ".harness", "runs", "tamper", "journal.jsonl");
		const original = await readFile(journalPath, "utf8");
		await writeFile(journalPath, original.replace('"action":"start_run"', '"action":"forged"'));
		await expect(store.loadRun("tamper")).rejects.toThrow(/hash|signature/);
		await writeFile(journalPath, `${original.split("\n")[0]}\n`);
		await expect(store.loadRun("tamper")).rejects.toThrow(/anchor/);
	});
});

describe("workspace fingerprint", () => {
	test("hashes a symlink target name without reading the external target", async () => {
		const { root } = await repository();
		const external = join(root, "..", `outside-${Date.now()}.txt`);
		await writeFile(external, "secret-one");
		await symlink(external, join(root, "link.txt"));
		const before = await workspaceFingerprint(root);
		await writeFile(external, "secret-two");
		const after = await workspaceFingerprint(root);
		expect(after).toBe(before);
		await rm(external, { force: true });
	});
});
