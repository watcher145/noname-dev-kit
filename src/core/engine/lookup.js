/**
 * 无名杀底层引擎源码直查（取代 L0-C 文档层）：
 * 直接用 acorn 对 gameDir/noname/ 下核心引擎文件建方法/事件处理器索引，
 * 返回精确的 file:line、函数签名、写入的 event/next 字段与精简源码切片。
 */
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse } from "acorn";

const ENGINE_CACHE = new Map();

const ENGINE_FILES = [
	{ rel: "noname/library/element/content.js", kind: "event_content" },
	{ rel: "noname/library/element/player.js", kind: "player_method" },
	{ rel: "noname/library/element/card.js", kind: "card_method" },
	{ rel: "noname/library/element/gameEvent.js", kind: "event_method" },
	{ rel: "noname/get/index.js", kind: "get_helper" },
	{ rel: "noname/game/index.js", kind: "game_helper" },
];

const PARSE_OPTS = {
	ecmaVersion: "latest",
	sourceType: "module",
	allowReturnOutsideFunction: true,
	allowAwaitOutsideFunction: true,
	locations: true,
	ranges: true,
};

function walkAst(node, fn) {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const x of node) walkAst(x, fn);
		return;
	}
	if (typeof node.type === "string" && fn(node) === false) return;
	for (const k of Object.keys(node)) {
		if (k === "loc" || k === "range" || k === "start" || k === "end") continue;
		const v = node[k];
		if (v && typeof v === "object") walkAst(v, fn);
	}
}

function propName(prop) {
	if (!prop) return null;
	if (prop.type === "Identifier") return prop.name;
	if (prop.type === "Literal" && typeof prop.value === "string") return prop.value;
	return null;
}

function paramsSummary(fnNode, text) {
	const params = fnNode?.params || [];
	return params.map((p) => text.slice(p.start, p.end)).join(", ");
}

function extractEventWrites(fnNode) {
	const writes = new Set();
	walkAst(fnNode, (node) => {
		if (node.type === "AssignmentExpression" && node.left.type === "MemberExpression") {
			const obj = node.left.object;
			const prop = node.left.property;
			if (
				obj?.type === "Identifier" &&
				["event", "next", "trigger", "this"].includes(obj.name) &&
				prop?.type === "Identifier"
			) {
				writes.add(`${obj.name}.${prop.name}`);
			}
		}
		if (
			node.type === "UpdateExpression" &&
			node.argument.type === "MemberExpression" &&
			node.argument.object?.type === "Identifier" &&
			["event", "trigger"].includes(node.argument.object.name) &&
			node.argument.property?.type === "Identifier"
		) {
			writes.add(`${node.argument.object.name}.${node.argument.property.name}`);
		}
	});
	return [...writes].slice(0, 18);
}

function indexEngineFile(root, spec) {
	const full = join(root, spec.rel);
	if (!existsSync(full)) return [];
	let text;
	let ast;
	try {
		text = readFileSync(full, "utf8");
		ast = parse(text, PARSE_OPTS);
	} catch {
		return [];
	}

	const entries = [];
	const rel = relative(root, full).replace(/\\/g, "/");
	const lines = text.split(/\r?\n/);

	const pushEntry = (name, fnNode, lineNode) => {
		const startLine = lineNode?.loc?.start?.line || fnNode?.loc?.start?.line || 1;
		const endLine = fnNode?.loc?.end?.line || startLine;
		entries.push({
			name,
			kind: spec.kind,
			file: rel,
			line: startLine,
			endLine,
			params: paramsSummary(fnNode, text),
			writes: extractEventWrites(fnNode),
			getSnippet: (maxLines = 45) => lines.slice(startLine - 1, Math.min(endLine, startLine - 1 + maxLines)).join("\n"),
		});
	};

	walkAst(ast, (node) => {
		// Class method: MethodDefinition
		if (node.type === "MethodDefinition" && node.key) {
			const name = propName(node.key);
			if (name && node.value) pushEntry(name, node.value, node);
			return false;
		}
		// Object property / exported handler: FunctionExpression or step ArrayExpression
		if (node.type === "Property" && node.value) {
			const name = propName(node.key);
			if (["FunctionExpression", "ArrowFunctionExpression"].includes(node.value.type)) {
				if (name) pushEntry(name, node.value, node);
				return false;
			}
			if (
				spec.kind === "event_content" &&
				node.value.type === "ArrayExpression" &&
				node.value.elements.some((el) => el && ["FunctionExpression", "ArrowFunctionExpression"].includes(el.type))
			) {
				if (name) {
					const firstFn = node.value.elements.find((el) => el && ["FunctionExpression", "ArrowFunctionExpression"].includes(el.type));
					const startLine = node.loc?.start?.line || 1;
					const endLine = node.value.loc?.end?.line || startLine;
					entries.push({
						name,
						kind: spec.kind,
						file: rel,
						line: startLine,
						endLine,
						params: paramsSummary(firstFn, text),
						writes: extractEventWrites(node.value),
						getSnippet: (maxLines = 45) => lines.slice(startLine - 1, Math.min(endLine, startLine - 1 + maxLines)).join("\n"),
					});
				}
				return false;
			}
		}
		// Top-level FunctionDeclaration / ExportNamedDeclaration
		if (node.type === "FunctionDeclaration" && node.id?.name) {
			pushEntry(node.id.name, node, node);
			return false;
		}
	});

	return entries;
}

function getEngineIndex(gameDir) {
	const root = resolve(gameDir);
	if (!ENGINE_CACHE.has(root)) {
		const all = [];
		for (const spec of ENGINE_FILES) {
			all.push(...indexEngineFile(root, spec));
		}
		ENGINE_CACHE.set(root, all);
	}
	return ENGINE_CACHE.get(root);
}

export function clearEngineLookupCache() {
	ENGINE_CACHE.clear();
}

/**
 * 底层引擎 AST 直查。
 * @param {string} query 方法名或事件名（如 "useCard", "damage", "addShownCards", "content:lose"）
 * @param {object} [options]
 * @param {string} options.gameDir
 * @param {string} [options.kind] 可选过滤："event_content" | "player_method" | "card_method" | "event_method" | "get_helper" | "game_helper"
 * @param {number} [options.top=5]
 * @param {number} [options.maxLines=45]
 */
export function engineLookup(query, options = {}) {
	const { gameDir, kind = null, top = 5, maxLines = 45 } = options;
	if (!gameDir || !existsSync(join(resolve(gameDir), "noname"))) {
		return { ok: false, error: `无效的无名杀目录（缺 noname/）：${gameDir}`, hits: [] };
	}
	const raw = String(query || "").trim();
	if (!raw) return { ok: true, query: raw, totalIndexed: 0, hits: [] };

	let filterKind = kind;
	let q = raw;
	if (raw.includes(":")) {
		const [prefix, rest] = raw.split(":", 2);
		const mapPrefix = {
			content: "event_content",
			player: "player_method",
			card: "card_method",
			event: "event_method",
			get: "get_helper",
			game: "game_helper",
		};
		if (mapPrefix[prefix]) {
			filterKind = mapPrefix[prefix];
			q = rest;
		}
	}

	const entries = getEngineIndex(gameDir);
	const pool = filterKind ? entries.filter((e) => e.kind === filterKind) : entries;
	const qLower = q.toLowerCase();

	const scored = [];
	for (const e of pool) {
		const nLower = e.name.toLowerCase();
		let s = 0;
		if (nLower === qLower) s += 100;
		else if (nLower.startsWith(qLower)) s += 60;
		else if (nLower.includes(qLower)) s += 35;
		else if (e.writes.some((w) => w.toLowerCase().includes(qLower))) s += 20;
		if (s > 0) {
			if (e.kind === "event_content" || e.kind === "player_method") s += 5;
			scored.push({ entry: e, score: s });
		}
	}

	scored.sort((a, b) => b.score - a.score);
	return {
		ok: true,
		query: raw,
		kind: filterKind || "all",
		totalIndexed: entries.length,
		hits: scored.slice(0, top).map(({ entry, score }) => ({
			name: entry.name,
			kind: entry.kind,
			file: entry.file,
			line: entry.line,
			endLine: entry.endLine,
			signature: `${entry.name}(${entry.params})`,
			writes: entry.writes,
			score,
			snippet: entry.getSnippet(maxLines),
		})),
	};
}
