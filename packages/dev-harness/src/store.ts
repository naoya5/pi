import { execFileSync } from "node:child_process";
import {
	createHash,
	createPrivateKey,
	createPublicKey,
	generateKeyPairSync,
	type KeyObject,
	randomUUID,
	sign,
	verify,
} from "node:crypto";
import { createReadStream } from "node:fs";
import {
	appendFile,
	chmod,
	lstat,
	mkdir,
	open,
	readdir,
	readFile,
	readlink,
	realpath,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import {
	type Actor,
	canonicalJson,
	digest,
	isUnknownRecord,
	type ProjectConfig,
	parseProjectConfig,
	parseRunState,
	type RunState,
	ValidationError,
} from "./domain.ts";

const PRIVATE_KEY_MODE = 0o600;
const DIRECTORY_MODE = 0o700;
const LOCK_STALE_MS = 30_000;

type JournalPayload = {
	readonly schemaVersion: 1;
	readonly runId: string;
	readonly revision: number;
	readonly action: string;
	readonly actor: Actor;
	readonly at: string;
	readonly previousHash: string | null;
	readonly stateHash: string;
	readonly state: RunState;
	readonly signer: string;
};

type JournalEnvelope = {
	readonly payload: JournalPayload;
	readonly hash: string;
	readonly signature: string;
};

type AnchorHead = {
	readonly hash: string;
	readonly revision: number;
};

type Anchor = {
	readonly schemaVersion: 1;
	readonly root: string;
	readonly signer: string;
	readonly publicKey: string;
	readonly heads: Readonly<Record<string, AnchorHead>>;
};

type Identity = {
	readonly privateKey: KeyObject;
	readonly publicKey: KeyObject;
	readonly publicKeyPem: string;
	readonly signer: string;
};

export type JournalStatus = {
	readonly valid: boolean;
	readonly entries: number;
	readonly lastHash: string | null;
	readonly lastRevision: number;
};

export type DoctorResult = {
	readonly ok: boolean;
	readonly checks: readonly { readonly name: string; readonly ok: boolean; readonly detail: string }[];
};

function parseJson(text: string, name: string): unknown {
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed;
	} catch (error) {
		throw new ValidationError(`${name} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
}

function unknownRecord(value: unknown, name: string): Record<string, unknown> {
	if (!isUnknownRecord(value)) throw new ValidationError(`${name} must be an object`);
	return value;
}

function requiredString(value: unknown, name: string): string {
	if (typeof value !== "string" || value === "") throw new ValidationError(`${name} must be a non-empty string`);
	return value;
}

function requiredInteger(value: unknown, name: string): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
		throw new ValidationError(`${name} must be a non-negative integer`);
	return value;
}

function parseActor(value: unknown): Actor {
	const data = unknownRecord(value, "journal actor");
	const model = data.model === undefined ? undefined : requiredString(data.model, "journal actor model");
	return { sessionId: requiredString(data.sessionId, "journal actor sessionId"), ...(model ? { model } : {}) };
}

function parseJournalEnvelope(value: unknown): JournalEnvelope {
	const envelope = unknownRecord(value, "journal entry");
	const payloadData = unknownRecord(envelope.payload, "journal payload");
	if (payloadData.schemaVersion !== 1) throw new ValidationError("Unsupported journal schemaVersion");
	const state = parseRunState(payloadData.state);
	const previousHash =
		payloadData.previousHash === null ? null : requiredString(payloadData.previousHash, "journal previousHash");
	const payload: JournalPayload = {
		schemaVersion: 1,
		runId: requiredString(payloadData.runId, "journal runId"),
		revision: requiredInteger(payloadData.revision, "journal revision"),
		action: requiredString(payloadData.action, "journal action"),
		actor: parseActor(payloadData.actor),
		at: requiredString(payloadData.at, "journal at"),
		previousHash,
		stateHash: requiredString(payloadData.stateHash, "journal stateHash"),
		state,
		signer: requiredString(payloadData.signer, "journal signer"),
	};
	return {
		payload,
		hash: requiredString(envelope.hash, "journal hash"),
		signature: requiredString(envelope.signature, "journal signature"),
	};
}

function parseAnchor(value: unknown): Anchor {
	const data = unknownRecord(value, "host anchor");
	if (data.schemaVersion !== 1) throw new ValidationError("Unsupported host anchor schemaVersion");
	const rawHeads = unknownRecord(data.heads, "host anchor heads");
	const heads: Record<string, AnchorHead> = {};
	for (const [runId, rawHead] of Object.entries(rawHeads)) {
		safeRunId(runId);
		const head = unknownRecord(rawHead, `host anchor head ${runId}`);
		heads[runId] = {
			hash: requiredString(head.hash, `host anchor head ${runId} hash`),
			revision: requiredInteger(head.revision, `host anchor head ${runId} revision`),
		};
	}
	return {
		schemaVersion: 1,
		root: requiredString(data.root, "host anchor root"),
		signer: requiredString(data.signer, "host anchor signer"),
		publicKey: requiredString(data.publicKey, "host anchor publicKey"),
		heads,
	};
}

async function exists(path: string): Promise<boolean> {
	try {
		await lstat(path);
		return true;
	} catch (error) {
		if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") return false;
		throw error;
	}
}

async function atomicWrite(path: string, content: string, mode = PRIVATE_KEY_MODE): Promise<void> {
	await mkdir(dirname(path), { recursive: true, mode: DIRECTORY_MODE });
	const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
	const handle = await open(temporary, "wx", mode);
	try {
		await handle.writeFile(content, "utf8");
		await handle.sync();
	} finally {
		await handle.close();
	}
	await rename(temporary, path);
}

function safeRunId(runId: string): string {
	if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(runId)) throw new ValidationError("Invalid run id");
	return runId;
}

async function ensureDirectoryIsNotSymlink(path: string): Promise<void> {
	if (!(await exists(path))) return;
	const info = await lstat(path);
	if (info.isSymbolicLink()) throw new ValidationError(`${path} must not be a symlink`);
	if (!info.isDirectory()) throw new ValidationError(`${path} must be a directory`);
}

export class HarnessStore {
	readonly root: string;
	readonly harnessDir: string;
	readonly identityDir: string;
	readonly anchorPath: string;
	private identity?: Identity;

	private constructor(root: string, identityDir: string) {
		this.root = root;
		this.harnessDir = join(root, ".harness");
		this.identityDir = identityDir;
		this.anchorPath = join(identityDir, "anchors", `${digest(root)}.json`);
	}

	static async open(root: string): Promise<HarnessStore> {
		const canonicalRoot = await realpath(resolve(root));
		const info = await stat(canonicalRoot);
		if (!info.isDirectory()) throw new ValidationError("Harness root must be a directory");
		const identityDir = resolve(process.env.PI_HARNESS_HOME ?? join(homedir(), ".pi", "agent", "dev-harness"));
		const store = new HarnessStore(canonicalRoot, identityDir);
		await ensureDirectoryIsNotSymlink(store.harnessDir);
		return store;
	}

	async initializeProject(config: ProjectConfig): Promise<void> {
		await this.withLock(join(this.harnessDir, ".lock"), async () => {
			await ensureDirectoryIsNotSymlink(this.harnessDir);
			await mkdir(join(this.harnessDir, "runs"), { recursive: true, mode: DIRECTORY_MODE });
			const configPath = join(this.harnessDir, "project.json");
			if (await exists(configPath)) {
				const current = parseProjectConfig(parseJson(await readFile(configPath, "utf8"), "project config"));
				if (canonicalJson(current) !== canonicalJson(config))
					throw new ValidationError("Project config already exists with different content");
			} else {
				await atomicWrite(configPath, `${JSON.stringify(config, null, 2)}\n`);
			}
			await this.ensureAnchor(false);
		});
	}

	async loadProjectConfig(): Promise<ProjectConfig> {
		return parseProjectConfig(
			parseJson(await readFile(join(this.harnessDir, "project.json"), "utf8"), "project config"),
		);
	}

	async createRun(state: RunState, actor: Actor): Promise<RunState> {
		if (state.revision !== 0 || state.stage.kind !== "intake")
			throw new ValidationError("A new run must start at intake revision 0");
		const runId = safeRunId(state.runId);
		return this.withLock(this.lockPath(runId), async () => {
			if (await exists(this.statePath(runId))) throw new ValidationError(`Run already exists: ${runId}`);
			await this.persist(runId, "start_run", actor, state, null);
			return state;
		});
	}

	async loadRun(runId: string): Promise<RunState> {
		const safeId = safeRunId(runId);
		await this.ensureAnchor(true);
		const envelopes = await this.readAndVerifyJournal(safeId);
		const latest = envelopes.at(-1);
		if (!latest) throw new ValidationError(`Run has no journal: ${safeId}`);
		const statePath = this.statePath(safeId);
		let state: RunState | undefined;
		if (await exists(statePath)) {
			try {
				state = parseRunState(parseJson(await readFile(statePath, "utf8"), "run state"));
			} catch {
				state = undefined;
			}
		}
		if (!state || digest(state) !== latest.payload.stateHash) {
			await atomicWrite(statePath, `${JSON.stringify(latest.payload.state, null, 2)}\n`);
			state = latest.payload.state;
		}
		await this.updateAnchorHead(safeId, latest.hash, latest.payload.revision);
		return state;
	}

	async mutateRun(
		runId: string,
		action: string,
		actor: Actor,
		mutate: (state: RunState) => RunState | Promise<RunState>,
	): Promise<RunState> {
		const safeId = safeRunId(runId);
		return this.withLock(this.lockPath(safeId), async () => {
			const current = await this.loadRun(safeId);
			const next = await mutate(current);
			if (next.runId !== safeId || next.revision !== current.revision + 1) {
				throw new ValidationError("A mutation must advance exactly one revision without changing runId");
			}
			const envelopes = await this.readAndVerifyJournal(safeId);
			await this.persist(safeId, action, actor, next, envelopes.at(-1)?.hash ?? null);
			return next;
		});
	}

	async listRuns(): Promise<readonly string[]> {
		const runsPath = join(this.harnessDir, "runs");
		if (!(await exists(runsPath))) return [];
		const values = await readdir(runsPath, { withFileTypes: true });
		return values
			.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
			.map((entry) => entry.name)
			.sort();
	}

	async verifyRun(runId: string): Promise<JournalStatus> {
		const envelopes = await this.readAndVerifyJournal(safeRunId(runId));
		const latest = envelopes.at(-1);
		return {
			valid: true,
			entries: envelopes.length,
			lastHash: latest?.hash ?? null,
			lastRevision: latest?.payload.revision ?? 0,
		};
	}

	async doctor(): Promise<DoctorResult> {
		const checks: { name: string; ok: boolean; detail: string }[] = [];
		try {
			await this.loadProjectConfig();
			checks.push({ name: "project-config", ok: true, detail: "valid" });
		} catch (error) {
			checks.push({
				name: "project-config",
				ok: false,
				detail: error instanceof Error ? error.message : String(error),
			});
		}
		try {
			await this.ensureAnchor(true);
			checks.push({ name: "host-anchor", ok: true, detail: "trusted signer present" });
		} catch (error) {
			checks.push({
				name: "host-anchor",
				ok: false,
				detail: error instanceof Error ? error.message : String(error),
			});
		}
		for (const runId of await this.listRuns()) {
			try {
				const status = await this.verifyRun(runId);
				checks.push({ name: `run:${runId}`, ok: true, detail: `${status.entries} signed journal entries` });
			} catch (error) {
				checks.push({
					name: `run:${runId}`,
					ok: false,
					detail: error instanceof Error ? error.message : String(error),
				});
			}
		}
		return { ok: checks.every((check) => check.ok), checks };
	}

	private async persist(
		runId: string,
		action: string,
		actor: Actor,
		state: RunState,
		previousHash: string | null,
	): Promise<void> {
		const identity = await this.ensureIdentity();
		const payload: JournalPayload = {
			schemaVersion: 1,
			runId,
			revision: state.revision,
			action,
			actor,
			at: state.updatedAt,
			previousHash,
			stateHash: digest(state),
			state,
			signer: identity.signer,
		};
		const hash = digest(payload);
		const signature = sign(null, Buffer.from(canonicalJson(payload)), identity.privateKey).toString("base64");
		const envelope: JournalEnvelope = { payload, hash, signature };
		await mkdir(this.runDir(runId), { recursive: true, mode: DIRECTORY_MODE });
		await appendFile(this.journalPath(runId), `${JSON.stringify(envelope)}\n`, {
			encoding: "utf8",
			mode: PRIVATE_KEY_MODE,
		});
		await atomicWrite(this.statePath(runId), `${JSON.stringify(state, null, 2)}\n`);
		await this.updateAnchorHead(runId, hash, state.revision);
	}

	private async readAndVerifyJournal(runId: string): Promise<readonly JournalEnvelope[]> {
		const anchor = await this.readAnchor();
		const publicKey = createPublicKey(anchor.publicKey);
		const text = await readFile(this.journalPath(runId), "utf8");
		const lines = text.split("\n").filter((line) => line !== "");
		const envelopes: JournalEnvelope[] = [];
		let previousHash: string | null = null;
		for (const [index, line] of lines.entries()) {
			const envelope = parseJournalEnvelope(parseJson(line, `journal line ${index + 1}`));
			if (envelope.payload.runId !== runId) throw new ValidationError("Journal runId mismatch");
			if (envelope.payload.revision !== index) throw new ValidationError("Journal revision sequence is broken");
			if (envelope.payload.previousHash !== previousHash) throw new ValidationError("Journal hash chain is broken");
			if (envelope.payload.stateHash !== digest(envelope.payload.state))
				throw new ValidationError("Journal state hash is invalid");
			if (envelope.hash !== digest(envelope.payload)) throw new ValidationError("Journal entry hash is invalid");
			if (envelope.payload.signer !== anchor.signer)
				throw new ValidationError("Journal signer does not match the host anchor");
			if (
				!verify(
					null,
					Buffer.from(canonicalJson(envelope.payload)),
					publicKey,
					Buffer.from(envelope.signature, "base64"),
				)
			) {
				throw new ValidationError("Journal signature is invalid");
			}
			envelopes.push(envelope);
			previousHash = envelope.hash;
		}
		const anchoredHead = anchor.heads[runId];
		if (
			anchoredHead &&
			!envelopes.some(
				(entry) => entry.hash === anchoredHead.hash && entry.payload.revision === anchoredHead.revision,
			)
		) {
			throw new ValidationError("Host anchor is not part of this journal history");
		}
		return envelopes;
	}

	private async ensureIdentity(): Promise<Identity> {
		if (this.identity) return this.identity;
		await mkdir(this.identityDir, { recursive: true, mode: DIRECTORY_MODE });
		const privatePath = join(this.identityDir, "identity.pem");
		const publicPath = join(this.identityDir, "identity.pub.pem");
		if (!(await exists(privatePath)) || !(await exists(publicPath))) {
			if ((await exists(privatePath)) || (await exists(publicPath)))
				throw new ValidationError("Incomplete harness signing identity");
			const pair = generateKeyPairSync("ed25519");
			const privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
			const publicPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
			await atomicWrite(privatePath, privatePem);
			await atomicWrite(publicPath, publicPem);
			await chmod(privatePath, PRIVATE_KEY_MODE);
		}
		const privatePem = await readFile(privatePath, "utf8");
		const publicKeyPem = await readFile(publicPath, "utf8");
		const privateKey = createPrivateKey(privatePem);
		const publicKey = createPublicKey(publicKeyPem);
		const signer = digest(publicKeyPem);
		this.identity = { privateKey, publicKey, publicKeyPem, signer };
		return this.identity;
	}

	private async updateAnchorHead(runId: string, hash: string, revision: number): Promise<void> {
		await this.withLock(`${this.anchorPath}.lock`, async () => {
			const anchor = await this.readAnchor();
			const current = anchor.heads[runId];
			if (current && current.revision > revision) throw new ValidationError("Refusing to roll back the host anchor");
			if (current?.hash === hash && current.revision === revision) return;
			const heads = { ...anchor.heads, [runId]: { hash, revision } };
			await atomicWrite(this.anchorPath, `${JSON.stringify({ ...anchor, heads }, null, 2)}\n`);
		});
	}

	private async ensureAnchor(requireExisting: boolean): Promise<Anchor> {
		if (await exists(this.anchorPath)) return this.readAnchor();
		if (requireExisting)
			throw new ValidationError("Host anchor is missing; a human must re-approve this repository on this machine");
		if ((await this.listRuns()).length > 0)
			throw new ValidationError("Refusing to trust existing run state without a host anchor");
		const identity = await this.ensureIdentity();
		const anchor: Anchor = {
			schemaVersion: 1,
			root: this.root,
			signer: identity.signer,
			publicKey: identity.publicKeyPem,
			heads: {},
		};
		await atomicWrite(this.anchorPath, `${JSON.stringify(anchor, null, 2)}\n`);
		return anchor;
	}

	private async readAnchor(): Promise<Anchor> {
		const anchor = parseAnchor(parseJson(await readFile(this.anchorPath, "utf8"), "host anchor"));
		if (anchor.root !== this.root) throw new ValidationError("Host anchor root mismatch");
		if (anchor.signer !== digest(anchor.publicKey))
			throw new ValidationError("Host anchor signer fingerprint is invalid");
		return anchor;
	}

	private async withLock<T>(path: string, operation: () => Promise<T>): Promise<T> {
		await mkdir(dirname(path), { recursive: true, mode: DIRECTORY_MODE });
		const token = randomUUID();
		const acquire = async (): Promise<void> => {
			try {
				await mkdir(path, { mode: DIRECTORY_MODE });
				await writeFile(join(path, "holder.json"), JSON.stringify({ pid: process.pid, token, at: Date.now() }), {
					mode: PRIVATE_KEY_MODE,
				});
			} catch (error) {
				if (typeof error !== "object" || error === null || Reflect.get(error, "code") !== "EEXIST") throw error;
				const holder = parseJson(await readFile(join(path, "holder.json"), "utf8"), "lock holder");
				const data = unknownRecord(holder, "lock holder");
				const pid = requiredInteger(data.pid, "lock pid");
				const at = requiredInteger(data.at, "lock timestamp");
				let alive = true;
				try {
					process.kill(pid, 0);
				} catch (killError) {
					alive = !(
						typeof killError === "object" &&
						killError !== null &&
						Reflect.get(killError, "code") === "ESRCH"
					);
				}
				if (alive || Date.now() - at < LOCK_STALE_MS)
					throw new ValidationError(`Harness state is locked by pid ${pid}`);
				await ensureDirectoryIsNotSymlink(path);
				await rm(path, { recursive: true });
				await acquire();
			}
		};
		await acquire();
		try {
			return await operation();
		} finally {
			const holderPath = join(path, "holder.json");
			if (await exists(holderPath)) {
				const holder = unknownRecord(parseJson(await readFile(holderPath, "utf8"), "lock holder"), "lock holder");
				if (holder.token === token) await rm(path, { recursive: true });
			}
		}
	}

	private runDir(runId: string): string {
		return join(this.harnessDir, "runs", safeRunId(runId));
	}

	private statePath(runId: string): string {
		return join(this.runDir(runId), "state.json");
	}

	private journalPath(runId: string): string {
		return join(this.runDir(runId), "journal.jsonl");
	}

	private lockPath(runId: string): string {
		return join(this.runDir(runId), ".lock");
	}
}

function nulList(output: Buffer): readonly string[] {
	return output
		.toString("utf8")
		.split("\0")
		.filter((value) => value !== "")
		.map((value) => value.split(sep).join("/"));
}

export async function workspaceFingerprint(root: string): Promise<string> {
	const canonicalRoot = await realpath(resolve(root));
	const files = nulList(
		execFileSync("git", ["-C", canonicalRoot, "ls-files", "-co", "--exclude-standard", "-z"], {
			encoding: "buffer",
			maxBuffer: 64 * 1024 * 1024,
		}),
	)
		.filter((path) => path !== ".harness" && !path.startsWith(".harness/"))
		.sort();
	const hash = createHash("sha256");
	for (const path of files) {
		const absolute = resolve(canonicalRoot, path);
		const rel = relative(canonicalRoot, absolute);
		if (rel.startsWith("..") || rel === "")
			throw new ValidationError(`Fingerprint path escaped the repository: ${path}`);
		const info = await lstat(absolute);
		hash.update(`${path}\0${info.mode}\0`);
		if (info.isSymbolicLink()) {
			hash.update(`link\0${await readlink(absolute)}\0`);
			continue;
		}
		if (!info.isFile()) continue;
		for await (const chunk of createReadStream(absolute)) hash.update(chunk);
		hash.update("\0");
	}
	return hash.digest("hex");
}

export async function changedPaths(root: string, config: ProjectConfig): Promise<readonly string[]> {
	const canonicalRoot = await realpath(resolve(root));
	const candidates = [`${config.project.remote}/${config.project.defaultBranch}`, config.project.defaultBranch];
	let base: string | undefined;
	for (const candidate of candidates) {
		try {
			base = execFileSync("git", ["-C", canonicalRoot, "merge-base", "HEAD", candidate], {
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			}).trim();
			break;
		} catch {}
	}
	if (!base) throw new ValidationError(`Cannot resolve base branch ${config.project.defaultBranch}`);
	const outputs = [
		execFileSync("git", ["-C", canonicalRoot, "diff", "--name-only", "-z", base, "HEAD"], { encoding: "buffer" }),
		execFileSync("git", ["-C", canonicalRoot, "diff", "--name-only", "-z"], { encoding: "buffer" }),
		execFileSync("git", ["-C", canonicalRoot, "diff", "--cached", "--name-only", "-z"], { encoding: "buffer" }),
		execFileSync("git", ["-C", canonicalRoot, "ls-files", "--others", "--exclude-standard", "-z"], {
			encoding: "buffer",
		}),
	];
	return [...new Set(outputs.flatMap(nulList))]
		.filter((path) => path !== ".harness" && !path.startsWith(".harness/"))
		.sort();
}
