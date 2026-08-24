#!/usr/bin/env node

import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

process.umask(0o077);

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rawArgs = process.argv.slice(2);
const separator = rawArgs.indexOf("--");
const launcherArgs = separator === -1 ? rawArgs : rawArgs.slice(0, separator);
const piArgs = separator === -1 ? [] : rawArgs.slice(separator + 1);

if (launcherArgs[0] === "--help" || launcherArgs[0] === "-h") {
	process.stdout.write("Usage: devp [product-git-repository] [-- <pi arguments>]\n");
	process.exit(0);
}
if (launcherArgs.length > 1) throw new Error("devp accepts at most one product repository");

const blockedPiFlags = new Set([
	"-e",
	"--extension",
	"--no-extensions",
	"--skill",
	"--no-skills",
	"--prompt-template",
	"--no-prompt-templates",
	"--theme",
	"--no-themes",
	"--append-system-prompt",
	"--system-prompt",
	"--no-context-files",
]);
if (piArgs.some((arg) => blockedPiFlags.has(arg) || [...blockedPiFlags].some((flag) => arg.startsWith(`${flag}=`)))) {
	throw new Error("Pi resource and system-prompt flags are fixed by the production harness");
}

const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
if (nodeMajor < 24) throw new Error(`Node.js 24 or newer is required; found ${process.versions.node}`);

const requestedProduct = realpathSync(resolve(launcherArgs[0] ?? process.cwd()));
if (!statSync(requestedProduct).isDirectory()) throw new Error("Product path must be a directory");
const productRoot = realpathSync(
	execFileSync("git", ["-C", requestedProduct, "rev-parse", "--show-toplevel"], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	}).trim(),
);
if (productRoot !== requestedProduct) throw new Error(`Use the git repository root: ${productRoot}`);

const paths = {
	harness: join(sourceRoot, "packages", "dev-harness", "src", "extension.ts"),
	piPackage: join(sourceRoot, "packages", "coding-agent", "package.json"),
	subagent: join(sourceRoot, "packages", "coding-agent", "examples", "extensions", "subagent", "index.ts"),
	gondolin: join(sourceRoot, "packages", "coding-agent", "examples", "extensions", "gondolin", "index.ts"),
	skills: join(sourceRoot, "packages", "dev-harness", "skills"),
	prompts: join(sourceRoot, "packages", "dev-harness", "prompts"),
};
for (const [name, path] of Object.entries(paths)) {
	if (!existsSync(path)) throw new Error(`Harness prerequisite missing (${name}): ${path}`);
}
let installedPiVersion;
try {
	installedPiVersion = execFileSync("pi", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
} catch {
	throw new Error("The existing pi command is required on PATH.");
}
const expectedPiVersion = JSON.parse(readFileSync(paths.piPackage, "utf8")).version;
if (installedPiVersion !== expectedPiVersion) {
	throw new Error(`devp requires pi ${expectedPiVersion}; found ${installedPiVersion}. Update the installed pi first.`);
}

try {
	execFileSync("qemu-img", ["--version"], { stdio: "ignore" });
} catch {
	throw new Error("Gondolin requires qemu-img. Install QEMU before launching; host fallback is disabled.");
}


const fixedArgs = [
	"--no-extensions",
	"--no-skills",
	"--no-prompt-templates",
	"--no-themes",
	"--no-context-files",
	"--no-session",
	"--approve",
	"-e",
	paths.harness,
	"-e",
	paths.subagent,
	"-e",
	paths.gondolin,
	"--skill",
	paths.skills,
	"--prompt-template",
	paths.prompts,
	...piArgs,
];

const child = spawn("pi", fixedArgs, {
	cwd: productRoot,
	env: process.env,
	shell: false,
	stdio: "inherit",
});
const forwardedSignals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"];
for (const signal of forwardedSignals) process.on(signal, () => child.kill(signal));

const { promise, resolve: resolveExit, reject: rejectExit } = Promise.withResolvers();
child.once("error", rejectExit);
child.once("exit", (code, signal) => resolveExit({ code, signal }));

try {
	const result = await promise;
	if (result.signal) {
		const signalExitCodes = { SIGHUP: 129, SIGINT: 130, SIGQUIT: 131, SIGTERM: 143 };
		process.exitCode = signalExitCodes[result.signal] ?? 128;
	} else {
		process.exitCode = result.code ?? 1;
	}
} finally {
	for (const signal of forwardedSignals) process.removeAllListeners(signal);
}
