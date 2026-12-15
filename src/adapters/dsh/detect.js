/**
 * 游戏目录解析：config → 环境变量 → 设置文件 → 自动探测。
 *
 * 为什么不依赖插件 Config schema：
 * `@deepseek-ai/schemastery` 虽在 profile 的 node_modules 里，但以 link: 安装的插件
 * 从真实路径解析不到它（Node 会把符号链接还原成真实路径）。
 * 导出非 schemastery 的 Config 可能让宿主加载失败。
 *
 * 所以这里做成「零配置也能用」：拿不到 config 就依次回退，最后自动探测。
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

const NAME_RE = /noname|无名/i;
const SHELL_DIRS = new Set(["resources", "app", "www", "game", "src"]);
const SKIP_DIRS = new Set([
	"node_modules", "Windows", "Program Files", "Program Files (x86)",
	"$Recycle.Bin", "System Volume Information", "AppData", "assets",
	"audio", "font", "image", "card", "character", "extension", "noname",
]);
const MAX_CANDIDATES = 8;

function looksLikeGameRoot(dir) {
	if (!existsSync(join(dir, "extension"))) return false;
	return ["noname.js", "noname", "game"].some((marker) => existsSync(join(dir, marker)));
}

function scan(dir, depth, matched, out) {
	if (depth > (matched ? 8 : 4) || out.length >= MAX_CANDIDATES) return;
	let entries;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const name = entry.name;
		if (SKIP_DIRS.has(name) && !SHELL_DIRS.has(name.toLowerCase()) && !NAME_RE.test(name)) continue;
		const full = join(dir, name);
		const nameMatched = matched || NAME_RE.test(name);
		if (looksLikeGameRoot(full)) {
			out.push(full);
			if (out.length >= MAX_CANDIDATES) return;
			continue;
		}
		if (depth < 2 || nameMatched || SHELL_DIRS.has(name.toLowerCase())) {
			scan(full, depth + 1, nameMatched, out);
		}
	}
}

/** 探测本机的无名杀目录候选。 */
export function detectCandidates(rootsOverride) {
	const roots = rootsOverride || [];
	if (!roots.length) {
		if (process.platform === "win32") {
			for (const letter of "DEFGHIJKLMNOPQRSTUVWXYZ") {
				const drive = `${letter}:\\`;
				if (existsSync(drive)) roots.push(drive);
			}
			roots.push(homedir());
		} else {
			roots.push("/");
			roots.push(homedir());
		}
	}
	const out = [];
	for (const root of roots) scan(root, 0, NAME_RE.test(root), out);
	return out;
}

function settingsPath() {
	return join(process.env.DSH_HOME || join(homedir(), ".dsh"), "noname-dev-kit.json");
}

export function readSettings() {
	try {
		return JSON.parse(readFileSync(settingsPath(), "utf8"));
	} catch {
		return {};
	}
}

export function writeSettings(settings) {
	try {
		writeFileSync(settingsPath(), JSON.stringify(settings, null, 2) + "\n", "utf8");
		return true;
	} catch {
		return false;
	}
}

/**
 * 解析游戏目录（按优先级）。
 * @returns {{gameDir:string|null, source:string, candidates:string[]}}
 */
export function resolveGameDir(configGameDir) {
	const candidates = [];

	if (configGameDir && looksLikeGameRoot(resolve(configGameDir))) {
		return { gameDir: resolve(configGameDir), source: "config", candidates };
	}
	if (process.env.NONAME_DIR && looksLikeGameRoot(resolve(process.env.NONAME_DIR))) {
		return { gameDir: resolve(process.env.NONAME_DIR), source: "env", candidates };
	}
	const saved = readSettings().gameDir;
	if (saved && looksLikeGameRoot(resolve(saved))) {
		return { gameDir: resolve(saved), source: "settings", candidates };
	}
	// 从当前工作目录向上找
	let dir = process.cwd();
	for (let i = 0; i < 6; i++) {
		if (looksLikeGameRoot(dir)) return { gameDir: dir, source: "cwd", candidates };
		const parent = resolve(dir, "..");
		if (parent === dir) break;
		dir = parent;
	}
	// 最后自动探测
	const detected = detectCandidates();
	candidates.push(...detected);
	if (detected.length) return { gameDir: detected[0], source: "detected", candidates: detected };
	return { gameDir: null, source: "none", candidates };
}
