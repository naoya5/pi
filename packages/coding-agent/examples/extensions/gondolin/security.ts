import type { ShadowContext } from "@earendil-works/gondolin";

const SAFE_ENVIRONMENT = new Set(["CI", "COLORTERM", "FORCE_COLOR", "LANG", "LC_ALL", "NO_COLOR", "TERM", "TZ"]);

export const ALLOWED_HTTP_HOSTS: readonly string[] = [
	"github.com",
	"*.github.com",
	"api.github.com",
	"raw.githubusercontent.com",
	"objects.githubusercontent.com",
	"registry.npmjs.org",
	"npmjs.org",
	"*.npmjs.org",
	"pypi.org",
	"files.pythonhosted.org",
	"crates.io",
	"*.crates.io",
	"proxy.golang.org",
	"sum.golang.org",
	"repo1.maven.org",
	"plugins.gradle.org",
];

const HIDDEN_DIRECTORIES = new Set([".aws", ".azure", ".gnupg", ".harness", ".kube", ".pi", ".ssh"]);
const HIDDEN_FILES = new Set([".npmrc", ".pypirc", "auth.json", "credentials", "credentials.json", "known_hosts"]);
export function createSafeRegex(pattern: string, ignoreCase: boolean | undefined): RegExp {
	if (pattern.length === 0 || pattern.length > 256) throw new Error("Regex patterns must contain 1-256 characters");
	if (/[+*{}()|]/.test(pattern) || /\\[1-9]/.test(pattern)) {
		throw new Error(
			"Sandbox grep regexes allow literals, anchors, dots, character classes, escapes, and optional atoms only",
		);
	}
	// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- the restricted grammar above excludes nested and repeating quantifiers.
	return new RegExp(pattern, ignoreCase ? "i" : undefined);
}

export function sanitizeGuestEnv(env: NodeJS.ProcessEnv | undefined): Record<string, string> | undefined {
	if (!env) return undefined;
	const result: Record<string, string> = {};
	for (const key of SAFE_ENVIRONMENT) {
		const value = env[key];
		if (value !== undefined) result[key] = value;
	}
	return result;
}

export function shouldShadowWorkspacePath(context: ShadowContext): boolean {
	const segments = context.path.split("/").filter(Boolean);
	if (segments.some((segment) => HIDDEN_DIRECTORIES.has(segment))) return true;
	const name = segments.at(-1) ?? "";
	return (
		HIDDEN_FILES.has(name) ||
		/^\.env(?:\..*)?$/i.test(name) ||
		/\.(?:key|pem|p12|pfx)$/i.test(name) ||
		/^id_(?:dsa|ecdsa|ed25519|rsa)(?:\.pub)?$/i.test(name)
	);
}
