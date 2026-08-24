#!/usr/bin/env node

import { spawn } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { delimiter } from "node:path";
import { pathToFileURL } from "node:url";
import { type CommandGate, type ProjectConfig, parseProjectConfig, ValidationError } from "./domain.ts";

export type GateResult = {
	readonly id: string;
	readonly category: CommandGate["category"];
	readonly status: "passed" | "failed" | "timed-out";
	readonly exitCode: number | null;
	readonly durationMs: number;
};

const DYNAMIC_INSTALL_EXECUTABLES = new Set(["npx", "pnpx", "bunx"]);
const INSTALL_SUBCOMMANDS = new Set(["add", "ci", "install"]);

export function assertSafeGate(gate: CommandGate): void {
	const executable = gate.argv[0].split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
	const args = gate.argv.slice(1);
	if (DYNAMIC_INSTALL_EXECUTABLES.has(executable))
		throw new ValidationError(`Gate ${gate.id} uses a dynamic package runner`);
	if ((executable === "pnpm" || executable === "yarn") && args[0] === "dlx") {
		throw new ValidationError(`Gate ${gate.id} uses a dynamic package runner`);
	}
	if (!["npm", "pnpm", "yarn", "bun"].includes(executable)) return;
	const subcommand = args.find((arg) => !arg.startsWith("-"));
	if (
		subcommand === "rebuild" ||
		(subcommand === "run" && ["preinstall", "install", "postinstall"].includes(args.at(-1) ?? ""))
	) {
		throw new ValidationError(`Gate ${gate.id} runs dependency lifecycle scripts`);
	}
	if (!subcommand || !INSTALL_SUBCOMMANDS.has(subcommand)) return;
	if (!args.some((arg) => arg === "--ignore-scripts" || arg === "--ignore-scripts=true")) {
		throw new ValidationError(`Gate ${gate.id} must disable dependency lifecycle scripts`);
	}
}

function gateEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const result: NodeJS.ProcessEnv = {
		CI: "true",
		LANG: "C.UTF-8",
		LC_ALL: "C.UTF-8",
		TZ: "UTC",
	};
	for (const name of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "SystemRoot", "COMSPEC", "PATHEXT"]) {
		const value = source[name];
		if (value) result[name] = value;
	}
	return result;
}

export async function runGate(
	gate: CommandGate,
	cwd: string,
	sourceEnv: NodeJS.ProcessEnv = process.env,
): Promise<GateResult> {
	assertSafeGate(gate);
	const started = performance.now();
	return new Promise((resolve, reject) => {
		const child = spawn(gate.argv[0], gate.argv.slice(1), {
			cwd,
			detached: process.platform !== "win32",
			env: gateEnvironment(sourceEnv),
			shell: false,
			stdio: "inherit",
			windowsHide: true,
		});
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			if (child.pid && process.platform !== "win32") {
				try {
					process.kill(-child.pid, "SIGKILL");
				} catch {
					child.kill("SIGKILL");
				}
			} else {
				child.kill("SIGKILL");
			}
		}, gate.timeoutSeconds * 1000);
		child.once("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.once("close", (code) => {
			clearTimeout(timer);
			resolve({
				id: gate.id,
				category: gate.category,
				status: timedOut ? "timed-out" : code === 0 ? "passed" : "failed",
				exitCode: code,
				durationMs: Math.round(performance.now() - started),
			});
		});
	});
}

export async function runCi(root: string, sourceEnv: NodeJS.ProcessEnv = process.env): Promise<readonly GateResult[]> {
	const raw: unknown = JSON.parse(await readFile(`${root}/.harness/project.json`, "utf8"));
	const config = parseProjectConfig(raw);
	const results: GateResult[] = [];
	for (const gate of config.gates) {
		process.stdout.write(`\n[harness] ${gate.category}/${gate.id}: ${gate.argv.join(" ")}\n`);
		const result = await runGate(gate, root, sourceEnv);
		results.push(result);
		process.stdout.write(`[harness] ${gate.id}: ${result.status} (${result.durationMs}ms)\n`);
		if (result.status !== "passed") break;
	}
	await writeSummary(config, results, sourceEnv.GITHUB_STEP_SUMMARY);
	return results;
}

async function writeSummary(
	config: ProjectConfig,
	results: readonly GateResult[],
	summaryPath: string | undefined,
): Promise<void> {
	if (!summaryPath) return;
	const rows = results.map(
		(result) => `| ${result.category} | ${result.id} | ${result.status} | ${result.durationMs}ms |`,
	);
	await appendFile(
		summaryPath,
		[
			`## Harness Quality: ${config.project.name}`,
			"",
			"| Category | Gate | Status | Duration |",
			"|---|---|---|---:|",
			...rows,
			"",
		].join("\n"),
		"utf8",
	);
}

export async function doctor(root: string): Promise<readonly string[]> {
	const errors: string[] = [];
	try {
		const raw: unknown = JSON.parse(await readFile(`${root}/.harness/project.json`, "utf8"));
		const config = parseProjectConfig(raw);
		for (const gate of config.gates) {
			try {
				assertSafeGate(gate);
			} catch (error) {
				errors.push(error instanceof Error ? error.message : String(error));
			}
		}
	} catch (error) {
		errors.push(error instanceof Error ? error.message : String(error));
	}
	if ((process.env.PATH ?? "").split(delimiter).length === 0) errors.push("PATH is empty");
	return errors;
}

async function main(): Promise<void> {
	const [command = "ci", root = process.cwd()] = process.argv.slice(2);
	if (command === "ci") {
		const results = await runCi(root);
		if (results.length === 0 || results.some((result) => result.status !== "passed")) process.exitCode = 1;
		return;
	}
	if (command === "doctor") {
		const errors = await doctor(root);
		for (const error of errors) process.stderr.write(`${error}\n`);
		process.exitCode = errors.length === 0 ? 0 : 1;
		return;
	}
	throw new ValidationError(`Unknown command: ${command}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	main().catch((error) => {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	});
}
