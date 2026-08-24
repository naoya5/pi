import { createHash } from "node:crypto";
import { posix } from "node:path";

export const SCHEMA_VERSION = 1;

export type Actor = {
	readonly sessionId: string;
	readonly model?: string;
};

export type GateCategory = "setup" | "lint" | "typecheck" | "test" | "security";

export type CommandGate = {
	readonly id: string;
	readonly category: GateCategory;
	readonly argv: readonly [string, ...string[]];
	readonly timeoutSeconds: number;
};

export type ProjectConfig = {
	readonly schemaVersion: 1;
	readonly project: {
		readonly name: string;
		readonly defaultBranch: string;
		readonly remote: string;
	};
	readonly gates: readonly CommandGate[];
	readonly requiredChecks: readonly string[];
	readonly networkAllowedHosts: readonly string[];
	readonly harnessSource: {
		readonly repository: "naoya5/pi";
		readonly commit: string;
	};
};

export type PlanUnit = {
	readonly id: string;
	readonly title: string;
	readonly dependsOn: readonly string[];
	readonly writeScopes: readonly string[];
	readonly acceptance: readonly string[];
};

export type Plan = {
	readonly artifact: string;
	readonly artifactDigest: string;
	readonly units: readonly PlanUnit[];
	readonly waves: readonly (readonly string[])[];
};

export type Specification = {
	readonly artifact: string;
	readonly artifactDigest: string;
};

export type PendingApproval = { readonly kind: "pending" };
export type ApprovedSpecification = {
	readonly kind: "approved";
	readonly by: Actor;
	readonly at: string;
	readonly configDigest: string;
};

export type TaskClaim = {
	readonly taskId: string;
	readonly owner: Actor;
	readonly at: string;
};

export type TaskCompletion = {
	readonly taskId: string;
	readonly owner: Actor;
	readonly at: string;
	readonly evidence: string;
	readonly fingerprint: string;
};

export type ProofKind = "unit" | "integration" | "e2e" | "lint" | "typecheck" | "security" | "performance";
export type Proof = {
	readonly kind: ProofKind;
	readonly surface: string;
	readonly evidence: string;
	readonly verifier: Actor;
	readonly at: string;
	readonly fingerprint: string;
};

export type ReviewKind = "quality" | "test" | "security";
export type Review = {
	readonly kind: ReviewKind;
	readonly verdict: "PASS" | "FAIL";
	readonly evidence: string;
	readonly reviewer: Actor;
	readonly at: string;
	readonly fingerprint: string;
};

export type Decision = {
	readonly at: string;
	readonly phase: PhaseKind;
	readonly decision: string;
	readonly why: string;
	readonly evidence: string;
	readonly result: string;
};

export type Lesson = {
	readonly at: string;
	readonly kind: "rule" | "test" | "architecture" | "process";
	readonly observation: string;
	readonly structuralChange: string;
	readonly evidence: string;
};

export type PullRequest = {
	readonly number: number;
	readonly url: string;
	readonly headSha: string;
};

export type Activity =
	| { readonly kind: "active" }
	| { readonly kind: "blocked"; readonly reason: string; readonly since: string };

export type IntakeStage = { readonly kind: "intake" };
export type SpecifiedStage = {
	readonly kind: "specified";
	readonly specification: Specification;
	readonly approval: PendingApproval | ApprovedSpecification;
};
export type PlannedStage = {
	readonly kind: "planned";
	readonly specification: Specification;
	readonly approval: ApprovedSpecification;
	readonly plan: Plan;
};
export type ImplementingStage = {
	readonly kind: "implementing";
	readonly specification: Specification;
	readonly approval: ApprovedSpecification;
	readonly plan: Plan;
	readonly claims: readonly TaskClaim[];
	readonly completions: readonly TaskCompletion[];
};
export type VerifyingStage = Omit<ImplementingStage, "kind"> & {
	readonly kind: "verifying";
	readonly fingerprint: string;
	readonly proofs: readonly Proof[];
};
export type ReviewingStage = Omit<VerifyingStage, "kind"> & {
	readonly kind: "reviewing";
	readonly reviews: readonly Review[];
};
export type DraftPrStage = Omit<ReviewingStage, "kind"> & {
	readonly kind: "draft-pr";
	readonly pullRequest: PullRequest;
};
export type PrReadyStage = Omit<DraftPrStage, "kind"> & { readonly kind: "pr-ready" };
export type ShippedStage = Omit<PrReadyStage, "kind"> & {
	readonly kind: "shipped";
	readonly mergedSha: string;
};

export type RunStage =
	| IntakeStage
	| SpecifiedStage
	| PlannedStage
	| ImplementingStage
	| VerifyingStage
	| ReviewingStage
	| DraftPrStage
	| PrReadyStage
	| ShippedStage;

export type PhaseKind = RunStage["kind"];

export type RunState = {
	readonly schemaVersion: 1;
	readonly runId: string;
	readonly objective: string;
	readonly acceptanceCriteria: readonly string[];
	readonly activity: Activity;
	readonly revision: number;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly stage: RunStage;
	readonly decisions: readonly Decision[];
	readonly lessons: readonly Lesson[];
};

export class ValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ValidationError";
	}
}

export function isUnknownRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function object(value: unknown, name: string, keys: readonly string[]): Record<string, unknown> {
	if (!isUnknownRecord(value)) throw new ValidationError(`${name} must be an object`);
	const unknownKeys = Object.keys(value).filter((key) => !keys.includes(key));
	if (unknownKeys.length > 0) throw new ValidationError(`${name} has unknown fields: ${unknownKeys.join(", ")}`);
	return value;
}

function string(value: unknown, name: string): string {
	if (typeof value !== "string" || value.trim() === "")
		throw new ValidationError(`${name} must be a non-empty string`);
	return value;
}

function integer(value: unknown, name: string, minimum = 0): number {
	if (!Number.isInteger(value) || typeof value !== "number" || value < minimum) {
		throw new ValidationError(`${name} must be an integer >= ${minimum}`);
	}
	return value;
}

function strings(value: unknown, name: string, allowEmpty = false): readonly string[] {
	if (!Array.isArray(value)) throw new ValidationError(`${name} must be an array`);
	const result = value.map((entry, index) => string(entry, `${name}[${index}]`));
	if (!allowEmpty && result.length === 0) throw new ValidationError(`${name} must not be empty`);
	return result;
}

function entries(value: unknown, name: string): readonly unknown[] {
	if (!Array.isArray(value)) throw new ValidationError(`${name} must be an array`);
	return value;
}

function actor(value: unknown, name: string): Actor {
	const data = object(value, name, ["sessionId", "model"]);
	const model = data.model === undefined ? undefined : string(data.model, `${name}.model`);
	return { sessionId: string(data.sessionId, `${name}.sessionId`), ...(model ? { model } : {}) };
}
function gateCategory(value: unknown, name: string): GateCategory {
	switch (value) {
		case "setup":
		case "lint":
		case "typecheck":
		case "test":
		case "security":
			return value;
		default:
			throw new ValidationError(`${name} is invalid`);
	}
}

function proofKind(value: unknown, name: string): ProofKind {
	switch (value) {
		case "unit":
		case "integration":
		case "e2e":
		case "lint":
		case "typecheck":
		case "security":
		case "performance":
			return value;
		default:
			throw new ValidationError(`${name} is invalid`);
	}
}

function reviewKind(value: unknown, name: string): ReviewKind {
	switch (value) {
		case "quality":
		case "test":
		case "security":
			return value;
		default:
			throw new ValidationError(`${name} is invalid`);
	}
}

function phaseKind(value: unknown, name: string): PhaseKind {
	switch (value) {
		case "intake":
		case "specified":
		case "planned":
		case "implementing":
		case "verifying":
		case "reviewing":
		case "draft-pr":
		case "pr-ready":
		case "shipped":
			return value;
		default:
			throw new ValidationError(`${name} is invalid`);
	}
}

function lessonKind(value: unknown, name: string): Lesson["kind"] {
	switch (value) {
		case "rule":
		case "test":
		case "architecture":
		case "process":
			return value;
		default:
			throw new ValidationError(`${name} is invalid`);
	}
}

function commandGate(value: unknown, index: number): CommandGate {
	const name = `gates[${index}]`;
	const data = object(value, name, ["id", "category", "argv", "timeoutSeconds"]);
	const category = gateCategory(data.category, `${name}.category`);
	const argv = strings(data.argv, `${name}.argv`);
	const executable = argv[0];
	if (!executable) throw new ValidationError(`${name}.argv must include an executable`);
	return {
		id: id(string(data.id, `${name}.id`), `${name}.id`),
		category,
		argv: [executable, ...argv.slice(1)],
		timeoutSeconds: integer(data.timeoutSeconds, `${name}.timeoutSeconds`, 1),
	};
}

function id(value: string, name: string): string {
	if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(value)) throw new ValidationError(`${name} has an invalid identifier`);
	return value;
}

function gitRef(value: unknown, name: string): string {
	const ref = string(value, name);
	if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref) || ref.includes("..") || ref.endsWith("/")) {
		throw new ValidationError(`${name} is not a safe git ref`);
	}
	return ref;
}

function commit(value: unknown, name: string): string {
	const sha = string(value, name);
	if (!/^[a-f0-9]{40}$/.test(sha)) throw new ValidationError(`${name} must be a 40-character commit SHA`);
	return sha;
}

export function parseProjectConfig(value: unknown): ProjectConfig {
	const data = object(value, "project config", [
		"schemaVersion",
		"project",
		"gates",
		"requiredChecks",
		"networkAllowedHosts",
		"harnessSource",
	]);
	if (data.schemaVersion !== SCHEMA_VERSION) throw new ValidationError("Unsupported project config schemaVersion");
	const project = object(data.project, "project", ["name", "defaultBranch", "remote"]);
	const source = object(data.harnessSource, "harnessSource", ["repository", "commit"]);
	if (source.repository !== "naoya5/pi") throw new ValidationError("harnessSource.repository must be naoya5/pi");
	const gates = entries(data.gates, "gates").map(commandGate);
	const gateIds = new Set(gates.map((gate) => gate.id));
	if (gateIds.size !== gates.length) throw new ValidationError("Gate ids must be unique");
	return {
		schemaVersion: SCHEMA_VERSION,
		project: {
			name: string(project.name, "project.name"),
			defaultBranch: gitRef(project.defaultBranch, "project.defaultBranch"),
			remote: id(string(project.remote, "project.remote"), "project.remote"),
		},
		gates,
		requiredChecks: strings(data.requiredChecks, "requiredChecks"),
		networkAllowedHosts: strings(data.networkAllowedHosts, "networkAllowedHosts").map((host, index) => {
			if (!/^[a-z0-9*.-]+$/i.test(host) || host.includes("..")) {
				throw new ValidationError(`networkAllowedHosts[${index}] is invalid`);
			}
			return host.toLowerCase();
		}),
		harnessSource: { repository: "naoya5/pi", commit: commit(source.commit, "harnessSource.commit") },
	};
}

export function normalizeScope(value: string): string {
	if (value.includes("\\") || value.startsWith("/") || value.includes("\0")) {
		throw new ValidationError(`Invalid write scope: ${value}`);
	}
	const wildcard = value.endsWith("/**");
	const normalized = posix.normalize(wildcard ? value.slice(0, -3) : value);
	if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
		throw new ValidationError(`Invalid write scope: ${value}`);
	}
	return wildcard ? `${normalized}/**` : normalized;
}

function scopePrefix(scope: string): string {
	return scope.endsWith("/**") ? scope.slice(0, -3) : scope;
}

export function scopesOverlap(left: string, right: string): boolean {
	const a = scopePrefix(normalizeScope(left));
	const b = scopePrefix(normalizeScope(right));
	return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function pathInScopes(path: string, scopes: readonly string[]): boolean {
	const normalized = normalizeScope(path);
	return scopes.some((scope) => {
		const cleanScope = normalizeScope(scope);
		const prefix = scopePrefix(cleanScope);
		return cleanScope.endsWith("/**")
			? normalized === prefix || normalized.startsWith(`${prefix}/`)
			: normalized === prefix;
	});
}

export function computeWaves(units: readonly PlanUnit[]): readonly (readonly string[])[] {
	const byId = new Map(units.map((unit) => [unit.id, unit]));
	const memo = new Map<string, number>();
	const visiting = new Set<string>();
	const depth = (unitId: string): number => {
		const known = memo.get(unitId);
		if (known !== undefined) return known;
		if (visiting.has(unitId)) throw new ValidationError(`Plan contains a cycle at ${unitId}`);
		const unit = byId.get(unitId);
		if (!unit) throw new ValidationError(`Unknown dependency: ${unitId}`);
		visiting.add(unitId);
		const result = unit.dependsOn.length === 0 ? 0 : Math.max(...unit.dependsOn.map(depth)) + 1;
		visiting.delete(unitId);
		memo.set(unitId, result);
		return result;
	};
	const groups = new Map<number, string[]>();
	for (const unit of units) {
		const unitDepth = depth(unit.id);
		const group = groups.get(unitDepth) ?? [];
		group.push(unit.id);
		groups.set(unitDepth, group);
	}
	return [...groups.entries()].sort(([left], [right]) => left - right).map(([, unitIds]) => unitIds.sort());
}

export function validatePlanUnits(values: readonly PlanUnit[]): readonly (readonly string[])[] {
	if (values.length === 0) throw new ValidationError("Plan must contain at least one unit");
	const ids = new Set<string>();
	for (const unit of values) {
		id(unit.id, "plan unit id");
		if (ids.has(unit.id)) throw new ValidationError(`Duplicate plan unit: ${unit.id}`);
		ids.add(unit.id);
		if (unit.title.trim() === "") throw new ValidationError(`Plan unit ${unit.id} needs a title`);
		if (unit.acceptance.length === 0) throw new ValidationError(`Plan unit ${unit.id} needs acceptance criteria`);
		if (unit.writeScopes.length === 0) throw new ValidationError(`Plan unit ${unit.id} needs a write scope`);
		unit.writeScopes.forEach(normalizeScope);
	}
	for (const unit of values) {
		for (const dependency of unit.dependsOn) {
			if (!ids.has(dependency))
				throw new ValidationError(`Plan unit ${unit.id} has unknown dependency ${dependency}`);
			if (dependency === unit.id) throw new ValidationError(`Plan unit ${unit.id} cannot depend on itself`);
		}
	}
	const waves = computeWaves(values);
	const byId = new Map(values.map((unit) => [unit.id, unit]));
	for (const wave of waves) {
		for (let left = 0; left < wave.length; left++) {
			for (let right = left + 1; right < wave.length; right++) {
				const leftUnit = byId.get(wave[left] ?? "");
				const rightUnit = byId.get(wave[right] ?? "");
				if (!leftUnit || !rightUnit) throw new ValidationError("Plan wave references an unknown unit");
				for (const leftScope of leftUnit.writeScopes) {
					for (const rightScope of rightUnit.writeScopes) {
						if (scopesOverlap(leftScope, rightScope)) {
							throw new ValidationError(
								`Same-wave write scopes overlap: ${leftUnit.id}:${leftScope} and ${rightUnit.id}:${rightScope}`,
							);
						}
					}
				}
			}
		}
	}
	return waves;
}

export function createPlan(params: {
	readonly artifact: string;
	readonly artifactDigest: string;
	readonly units: readonly PlanUnit[];
}): Plan {
	return { ...params, waves: validatePlanUnits(params.units) };
}

export function createRun(params: {
	readonly runId: string;
	readonly objective: string;
	readonly acceptanceCriteria: readonly string[];
	readonly now: string;
}): RunState {
	id(params.runId, "runId");
	if (params.objective.trim() === "") throw new ValidationError("objective must not be empty");
	if (params.acceptanceCriteria.length === 0) throw new ValidationError("acceptanceCriteria must not be empty");
	return {
		schemaVersion: SCHEMA_VERSION,
		runId: params.runId,
		objective: params.objective,
		acceptanceCriteria: params.acceptanceCriteria,
		activity: { kind: "active" },
		revision: 0,
		createdAt: params.now,
		updatedAt: params.now,
		stage: { kind: "intake" },
		decisions: [],
		lessons: [],
	};
}

function evolve(state: RunState, stage: RunStage, now: string): RunState {
	return { ...state, stage, revision: state.revision + 1, updatedAt: now };
}

export function specify(state: RunState, specification: Specification, now: string): RunState {
	if (state.stage.kind !== "intake") throw new ValidationError("Only an intake run can be specified");
	return evolve(state, { kind: "specified", specification, approval: { kind: "pending" } }, now);
}

export function approve(state: RunState, by: Actor, configDigest: string, now: string): RunState {
	if (state.stage.kind !== "specified") throw new ValidationError("Only a specified run can be approved");
	return evolve(
		state,
		{
			kind: "specified",
			specification: state.stage.specification,
			approval: { kind: "approved", by, at: now, configDigest },
		},
		now,
	);
}

export function planRun(state: RunState, plan: Plan, currentConfigDigest: string, now: string): RunState {
	if (state.stage.kind !== "specified" || state.stage.approval.kind !== "approved") {
		throw new ValidationError("The specification needs human approval before planning");
	}
	if (state.stage.approval.configDigest !== currentConfigDigest)
		throw new ValidationError("Project config changed after approval");
	return evolve(
		state,
		{ kind: "planned", specification: state.stage.specification, approval: state.stage.approval, plan },
		now,
	);
}

export function startImplementation(state: RunState, now: string): RunState {
	if (state.stage.kind !== "planned") throw new ValidationError("Only a planned run can start implementation");
	return evolve(state, { ...state.stage, kind: "implementing", claims: [], completions: [] }, now);
}

export function claimTask(state: RunState, taskId: string, owner: Actor, now: string): RunState {
	if (state.stage.kind !== "implementing") throw new ValidationError("Tasks can only be claimed while implementing");
	const task = state.stage.plan.units.find((unit) => unit.id === taskId);
	if (!task) throw new ValidationError(`Unknown task: ${taskId}`);
	if (state.stage.completions.some((completion) => completion.taskId === taskId))
		throw new ValidationError(`Task already complete: ${taskId}`);
	const existing = state.stage.claims.find((claim) => claim.taskId === taskId);
	if (existing && existing.owner.sessionId !== owner.sessionId)
		throw new ValidationError(`Task already claimed: ${taskId}`);
	const completed = new Set(state.stage.completions.map((completion) => completion.taskId));
	const blockedBy = task.dependsOn.filter((dependency) => !completed.has(dependency));
	if (blockedBy.length > 0) throw new ValidationError(`Task ${taskId} is blocked by ${blockedBy.join(", ")}`);
	if (existing) return state;
	return evolve(state, { ...state.stage, claims: [...state.stage.claims, { taskId, owner, at: now }] }, now);
}

export function completeTask(
	state: RunState,
	params: {
		readonly taskId: string;
		readonly owner: Actor;
		readonly evidence: string;
		readonly fingerprint: string;
		readonly now: string;
	},
): RunState {
	if (state.stage.kind !== "implementing") throw new ValidationError("Tasks can only complete while implementing");
	const claim = state.stage.claims.find((entry) => entry.taskId === params.taskId);
	if (!claim || claim.owner.sessionId !== params.owner.sessionId)
		throw new ValidationError("Only the task owner can complete it");
	if (state.stage.completions.some((entry) => entry.taskId === params.taskId))
		throw new ValidationError(`Task already complete: ${params.taskId}`);
	const completion: TaskCompletion = {
		taskId: params.taskId,
		owner: params.owner,
		at: params.now,
		evidence: string(params.evidence, "task evidence"),
		fingerprint: string(params.fingerprint, "workspace fingerprint"),
	};
	return evolve(state, { ...state.stage, completions: [...state.stage.completions, completion] }, params.now);
}

export function beginVerification(
	state: RunState,
	params: { readonly fingerprint: string; readonly changedPaths: readonly string[]; readonly now: string },
): RunState {
	if (state.stage.kind !== "implementing") throw new ValidationError("Only implementation can enter verification");
	const completeIds = new Set(state.stage.completions.map((entry) => entry.taskId));
	const incomplete = state.stage.plan.units.filter((unit) => !completeIds.has(unit.id)).map((unit) => unit.id);
	if (incomplete.length > 0) throw new ValidationError(`Incomplete tasks: ${incomplete.join(", ")}`);
	const scopes = state.stage.plan.units.flatMap((unit) => unit.writeScopes);
	const outside = params.changedPaths.filter((path) => !pathInScopes(path, scopes));
	if (outside.length > 0) throw new ValidationError(`Changed paths outside the plan: ${outside.join(", ")}`);
	return evolve(state, { ...state.stage, kind: "verifying", fingerprint: params.fingerprint, proofs: [] }, params.now);
}

export function recordProof(state: RunState, proof: Proof, now: string): RunState {
	if (state.stage.kind !== "verifying") throw new ValidationError("Proofs can only be recorded during verification");
	if (proof.fingerprint !== state.stage.fingerprint) throw new ValidationError("Proof is stale");
	return evolve(state, { ...state.stage, proofs: [...state.stage.proofs, proof] }, now);
}

export function beginReview(state: RunState, now: string): RunState {
	if (state.stage.kind !== "verifying") throw new ValidationError("Only verification can enter review");
	if (state.stage.proofs.length === 0) throw new ValidationError("At least one real-surface proof is required");
	return evolve(state, { ...state.stage, kind: "reviewing", reviews: [] }, now);
}

export function recordReview(state: RunState, review: Review, now: string): RunState {
	if (state.stage.kind !== "reviewing") throw new ValidationError("Reviews can only be recorded during review");
	if (review.fingerprint !== state.stage.fingerprint) throw new ValidationError("Review is stale");
	const implementers = new Set(state.stage.completions.map((entry) => entry.owner.sessionId));
	if (implementers.has(review.reviewer.sessionId))
		throw new ValidationError("An implementation session cannot review its own work");
	return evolve(state, { ...state.stage, reviews: [...state.stage.reviews, review] }, now);
}

export function passingReviewKinds(state: RunState): ReadonlySet<ReviewKind> {
	if (
		state.stage.kind !== "reviewing" &&
		state.stage.kind !== "draft-pr" &&
		state.stage.kind !== "pr-ready" &&
		state.stage.kind !== "shipped"
	) {
		return new Set();
	}
	const fingerprint = state.stage.fingerprint;
	const latest = new Map<ReviewKind, Review>();
	for (const review of state.stage.reviews) latest.set(review.kind, review);
	return new Set(
		[...latest.entries()]
			.filter(([, review]) => review.verdict === "PASS" && review.fingerprint === fingerprint)
			.map(([kind]) => kind),
	);
}

export function attachDraftPr(state: RunState, pullRequest: PullRequest, now: string): RunState {
	if (state.stage.kind !== "reviewing") throw new ValidationError("Only reviewed work can open a draft PR");
	const passed = passingReviewKinds(state);
	const required: readonly ReviewKind[] = ["quality", "test", "security"];
	for (const kind of required) {
		if (!passed.has(kind)) throw new ValidationError(`Missing current ${kind} PASS review`);
	}
	return evolve(state, { ...state.stage, kind: "draft-pr", pullRequest }, now);
}

export function markPrReady(state: RunState, headSha: string, now: string): RunState {
	if (state.stage.kind !== "draft-pr") throw new ValidationError("Only a draft PR can become ready");
	if (state.stage.pullRequest.headSha !== headSha) throw new ValidationError("PR head changed after review");
	return evolve(state, { ...state.stage, kind: "pr-ready" }, now);
}

export function markShipped(state: RunState, mergedSha: string, now: string): RunState {
	if (state.stage.kind !== "pr-ready") throw new ValidationError("Only a ready PR can be marked shipped");
	if (state.lessons.length === 0) throw new ValidationError("Record a structural lesson before closing the loop");
	return evolve(state, { ...state.stage, kind: "shipped", mergedSha: commit(mergedSha, "mergedSha") }, now);
}

export function returnToImplementation(state: RunState, now: string): RunState {
	const stage = state.stage;
	if (
		stage.kind !== "verifying" &&
		stage.kind !== "reviewing" &&
		stage.kind !== "draft-pr" &&
		stage.kind !== "pr-ready"
	) {
		throw new ValidationError("This phase cannot return to implementation");
	}
	return evolve(
		state,
		{
			kind: "implementing",
			specification: stage.specification,
			approval: stage.approval,
			plan: stage.plan,
			claims: stage.claims,
			completions: stage.completions,
		},
		now,
	);
}

export function addDecision(state: RunState, decision: Decision, now: string): RunState {
	return { ...state, decisions: [...state.decisions, decision], revision: state.revision + 1, updatedAt: now };
}

export function addLesson(state: RunState, lesson: Lesson, now: string): RunState {
	normalizeScope(lesson.structuralChange);
	return { ...state, lessons: [...state.lessons, lesson], revision: state.revision + 1, updatedAt: now };
}

export function canonicalJson(value: unknown): string {
	if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new ValidationError("Cannot canonicalize a non-finite number");
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (isUnknownRecord(value)) {
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
			.join(",")}}`;
	}
	throw new ValidationError(`Cannot canonicalize ${typeof value}`);
}

export function digest(value: unknown): string {
	return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function parseRunState(value: unknown): RunState {
	const data = object(value, "run state", [
		"schemaVersion",
		"runId",
		"objective",
		"acceptanceCriteria",
		"activity",
		"revision",
		"createdAt",
		"updatedAt",
		"stage",
		"decisions",
		"lessons",
	]);
	if (data.schemaVersion !== SCHEMA_VERSION) throw new ValidationError("Unsupported run state schemaVersion");
	const runId = id(string(data.runId, "runId"), "runId");
	const objective = string(data.objective, "objective");
	const acceptanceCriteria = strings(data.acceptanceCriteria, "acceptanceCriteria");
	const activity = parseActivity(data.activity);
	const revision = integer(data.revision, "revision");
	const createdAt = string(data.createdAt, "createdAt");
	const updatedAt = string(data.updatedAt, "updatedAt");
	const stage = parseStage(data.stage);
	const decisions = entries(data.decisions, "decisions").map(parseDecision);
	const lessons = entries(data.lessons, "lessons").map(parseLesson);
	return {
		schemaVersion: SCHEMA_VERSION,
		runId,
		objective,
		acceptanceCriteria,
		activity,
		revision,
		createdAt,
		updatedAt,
		stage,
		decisions,
		lessons,
	};
}

function parseActivity(value: unknown): Activity {
	const data = object(value, "activity", ["kind", "reason", "since"]);
	if (data.kind === "active") {
		if (data.reason !== undefined || data.since !== undefined)
			throw new ValidationError("Active activity cannot have blocker fields");
		return { kind: "active" };
	}
	if (data.kind === "blocked") {
		return {
			kind: "blocked",
			reason: string(data.reason, "activity.reason"),
			since: string(data.since, "activity.since"),
		};
	}
	throw new ValidationError("activity.kind is invalid");
}

function parseSpecification(value: unknown): Specification {
	const data = object(value, "specification", ["artifact", "artifactDigest"]);
	return {
		artifact: normalizeScope(string(data.artifact, "specification.artifact")),
		artifactDigest: string(data.artifactDigest, "specification.artifactDigest"),
	};
}

function parseApproval(value: unknown): PendingApproval | ApprovedSpecification {
	const data = object(value, "approval", ["kind", "by", "at", "configDigest"]);
	if (data.kind === "pending") {
		if (data.by !== undefined || data.at !== undefined || data.configDigest !== undefined)
			throw new ValidationError("Pending approval has extra fields");
		return { kind: "pending" };
	}
	if (data.kind === "approved") {
		return {
			kind: "approved",
			by: actor(data.by, "approval.by"),
			at: string(data.at, "approval.at"),
			configDigest: string(data.configDigest, "approval.configDigest"),
		};
	}
	throw new ValidationError("approval.kind is invalid");
}

function parsePlan(value: unknown): Plan {
	const data = object(value, "plan", ["artifact", "artifactDigest", "units", "waves"]);
	const units = entries(data.units, "plan.units").map(parsePlanUnit);
	const parsed = createPlan({
		artifact: normalizeScope(string(data.artifact, "plan.artifact")),
		artifactDigest: string(data.artifactDigest, "plan.artifactDigest"),
		units,
	});
	const suppliedWaves = entries(data.waves, "plan.waves").map((wave, index) => strings(wave, `plan.waves[${index}]`));
	if (canonicalJson(suppliedWaves) !== canonicalJson(parsed.waves))
		throw new ValidationError("plan.waves does not match the dependency graph");
	return parsed;
}

function parsePlanUnit(value: unknown, index: number): PlanUnit {
	const name = `plan.units[${index}]`;
	const data = object(value, name, ["id", "title", "dependsOn", "writeScopes", "acceptance"]);
	return {
		id: id(string(data.id, `${name}.id`), `${name}.id`),
		title: string(data.title, `${name}.title`),
		dependsOn: strings(data.dependsOn, `${name}.dependsOn`, true),
		writeScopes: strings(data.writeScopes, `${name}.writeScopes`).map(normalizeScope),
		acceptance: strings(data.acceptance, `${name}.acceptance`),
	};
}

function parseClaim(value: unknown, index: number): TaskClaim {
	const name = `claims[${index}]`;
	const data = object(value, name, ["taskId", "owner", "at"]);
	return {
		taskId: id(string(data.taskId, `${name}.taskId`), `${name}.taskId`),
		owner: actor(data.owner, `${name}.owner`),
		at: string(data.at, `${name}.at`),
	};
}

function parseCompletion(value: unknown, index: number): TaskCompletion {
	const name = `completions[${index}]`;
	const data = object(value, name, ["taskId", "owner", "at", "evidence", "fingerprint"]);
	return {
		taskId: id(string(data.taskId, `${name}.taskId`), `${name}.taskId`),
		owner: actor(data.owner, `${name}.owner`),
		at: string(data.at, `${name}.at`),
		evidence: string(data.evidence, `${name}.evidence`),
		fingerprint: string(data.fingerprint, `${name}.fingerprint`),
	};
}

function parseProof(value: unknown, index: number): Proof {
	const name = `proofs[${index}]`;
	const data = object(value, name, ["kind", "surface", "evidence", "verifier", "at", "fingerprint"]);
	const kind = proofKind(data.kind, `${name}.kind`);
	return {
		kind,
		surface: string(data.surface, `${name}.surface`),
		evidence: string(data.evidence, `${name}.evidence`),
		verifier: actor(data.verifier, `${name}.verifier`),
		at: string(data.at, `${name}.at`),
		fingerprint: string(data.fingerprint, `${name}.fingerprint`),
	};
}

function parseReview(value: unknown, index: number): Review {
	const name = `reviews[${index}]`;
	const data = object(value, name, ["kind", "verdict", "evidence", "reviewer", "at", "fingerprint"]);
	const kind = reviewKind(data.kind, `${name}.kind`);
	if (data.verdict !== "PASS" && data.verdict !== "FAIL") throw new ValidationError(`${name}.verdict is invalid`);
	return {
		kind,
		verdict: data.verdict,
		evidence: string(data.evidence, `${name}.evidence`),
		reviewer: actor(data.reviewer, `${name}.reviewer`),
		at: string(data.at, `${name}.at`),
		fingerprint: string(data.fingerprint, `${name}.fingerprint`),
	};
}

function parseStage(value: unknown): RunStage {
	if (!isUnknownRecord(value)) throw new ValidationError("stage must be an object");
	const kind = value.kind;
	if (kind === "intake") {
		object(value, "stage", ["kind"]);
		return { kind };
	}
	if (kind === "specified") {
		const data = object(value, "stage", ["kind", "specification", "approval"]);
		return { kind, specification: parseSpecification(data.specification), approval: parseApproval(data.approval) };
	}
	if (kind === "planned") {
		const data = object(value, "stage", ["kind", "specification", "approval", "plan"]);
		const approval = parseApproval(data.approval);
		if (approval.kind !== "approved") throw new ValidationError("Planned stage needs approval");
		return { kind, specification: parseSpecification(data.specification), approval, plan: parsePlan(data.plan) };
	}
	const implementationKeys = ["kind", "specification", "approval", "plan", "claims", "completions"];
	if (kind === "implementing") {
		const data = object(value, "stage", implementationKeys);
		return parseImplementation(kind, data);
	}
	const verificationKeys = [...implementationKeys, "fingerprint", "proofs"];
	if (kind === "verifying") {
		const data = object(value, "stage", verificationKeys);
		return {
			...parseImplementation("implementing", data),
			kind,
			fingerprint: string(data.fingerprint, "stage.fingerprint"),
			proofs: entries(data.proofs, "stage.proofs").map(parseProof),
		};
	}
	const reviewKeys = [...verificationKeys, "reviews"];
	if (kind === "reviewing" || kind === "draft-pr" || kind === "pr-ready" || kind === "shipped") {
		const extra = kind === "reviewing" ? [] : kind === "shipped" ? ["pullRequest", "mergedSha"] : ["pullRequest"];
		const data = object(value, "stage", [...reviewKeys, ...extra]);
		const base = {
			...parseImplementation("implementing", data),
			fingerprint: string(data.fingerprint, "stage.fingerprint"),
			proofs: entries(data.proofs, "stage.proofs").map(parseProof),
			reviews: entries(data.reviews, "stage.reviews").map(parseReview),
		};
		if (kind === "reviewing") return { ...base, kind };
		const pullRequest = parsePullRequest(data.pullRequest);
		if (kind === "draft-pr") return { ...base, kind, pullRequest };
		if (kind === "pr-ready") return { ...base, kind, pullRequest };
		return { ...base, kind, pullRequest, mergedSha: commit(data.mergedSha, "stage.mergedSha") };
	}
	throw new ValidationError("stage.kind is invalid");
}

function parseImplementation(kind: "implementing", data: Record<string, unknown>): ImplementingStage {
	const approval = parseApproval(data.approval);
	if (approval.kind !== "approved") throw new ValidationError("Implementation needs approval");
	return {
		kind,
		specification: parseSpecification(data.specification),
		approval,
		plan: parsePlan(data.plan),
		claims: entries(data.claims, "stage.claims").map(parseClaim),
		completions: entries(data.completions, "stage.completions").map(parseCompletion),
	};
}

function parsePullRequest(value: unknown): PullRequest {
	const data = object(value, "pullRequest", ["number", "url", "headSha"]);
	const url = string(data.url, "pullRequest.url");
	if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/.test(url))
		throw new ValidationError("pullRequest.url is invalid");
	return {
		number: integer(data.number, "pullRequest.number", 1),
		url,
		headSha: commit(data.headSha, "pullRequest.headSha"),
	};
}

function parseDecision(value: unknown, index: number): Decision {
	const name = `decisions[${index}]`;
	const data = object(value, name, ["at", "phase", "decision", "why", "evidence", "result"]);
	const phase = phaseKind(data.phase, `${name}.phase`);
	return {
		at: string(data.at, `${name}.at`),
		phase,
		decision: string(data.decision, `${name}.decision`),
		why: string(data.why, `${name}.why`),
		evidence: string(data.evidence, `${name}.evidence`),
		result: string(data.result, `${name}.result`),
	};
}

function parseLesson(value: unknown, index: number): Lesson {
	const name = `lessons[${index}]`;
	const data = object(value, name, ["at", "kind", "observation", "structuralChange", "evidence"]);
	const kind = lessonKind(data.kind, `${name}.kind`);
	return {
		at: string(data.at, `${name}.at`),
		kind,
		observation: string(data.observation, `${name}.observation`),
		structuralChange: normalizeScope(string(data.structuralChange, `${name}.structuralChange`)),
		evidence: string(data.evidence, `${name}.evidence`),
	};
}
