/**
 * 知识库加载器：读 kb/pitfalls/*.jsonl 与 kb/rules/*.jsonl。
 *
 * 设计约束：
 *   · JSONL 一行一条，注释行（# 开头）与空行跳过
 *   · 加载时立即做 schema 校验 —— 坏条目不进内存（否则 triage 会返回坏数据）
 *   · 不做缓存（每次读文件）—— 知识库是「数据」，改了就该立刻生效；
 *     性能上几十 KB 的 JSONL 读一遍 < 5ms，不值得引入过期风险
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PITFALL_SCHEMA, RULE_SCHEMA, SYMPTOM_SCHEMA, validateEntry, crossFieldChecks } from "./schema.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** 包根目录（src/core/kb → ../../..） */
export const PKG_ROOT = join(HERE, "..", "..", "..");
export const KB_ROOT = join(PKG_ROOT, "kb");

/**
 * 解析 JSONL。坏行不静默吞掉：收集进 errors，由调用方决定是否门禁失败。
 */
export function parseJsonl(text, source = "unknown") {
	const entries = [];
	const errors = [];
	const lines = text.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || line.startsWith("#")) continue;
		try {
			entries.push(JSON.parse(line));
		} catch (error) {
			errors.push(`${source}:${i + 1}: JSON 解析失败 —— ${error.message}`);
		}
	}
	return { entries, errors };
}

function listJsonlFiles(dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((name) => name.endsWith(".jsonl"))
		.map((name) => join(dir, name))
		.filter((full) => statSync(full).isFile())
		.sort();
}

/**
 * mtime 缓存：同一批文件未改动时复用上次解析结果。
 *
 * 为什么需要：triage 是高频调用（每次报错都调），而 99-legacy.jsonl 有 123KB。
 * 无缓存时每次都要读盘 + 全量 JSON.parse + schema 校验，浪费且拖慢。
 *
 * 为什么不彻底缓存：按 mtime 失效 —— 知识库是「数据」，改了就该立刻生效，
 * 缓存只在文件没变时生效，不引入过期风险。
 */
const loadCache = new Map();

function cacheKey(dir) {
	return dir;
}

function filesSignature(files) {
	return files
		.map((f) => {
			try {
				return `${f}:${statSync(f).mtimeMs}:${statSync(f).size}`;
			} catch {
				return `${f}:missing`;
			}
		})
		.join("|");
}

function withCache(kind, dir, files, compute) {
	const key = `${kind}::${cacheKey(dir)}`;
	const signature = filesSignature(files);
	const hit = loadCache.get(key);
	if (hit && hit.signature === signature) return hit.value;
	const value = compute();
	loadCache.set(key, { signature, value });
	return value;
}

/** 清空缓存（改了 kb 文件后或测试时用）。 */
export function clearKbCache() {
	loadCache.clear();
}

/**
 * 加载全部坑。
 * @returns {{pitfalls: object[], errors: string[], files: string[]}}
 */
export function loadPitfalls(kbRoot = KB_ROOT) {
	const dir = join(kbRoot, "pitfalls");
	const files = listJsonlFiles(dir);
	return withCache("pitfalls", dir, files, () => {
		const pitfalls = [];
		const errors = [];
		const warnings = [];
		const seen = new Set();
		for (const file of files) {
			const { entries, errors: parseErrors } = parseJsonl(readFileSync(file, "utf8"), file);
			errors.push(...parseErrors);
			for (const entry of entries) {
				const entryErrors = validateEntry(entry, PITFALL_SCHEMA, entry?.id || "unknown");
				const cross = crossFieldChecks(entry, "pitfall");
				entryErrors.push(...cross.errors);
				warnings.push(...cross.warnings);
				if (entryErrors.length) {
					errors.push(...entryErrors.map((e) => `${file}: ${e}`));
					continue;
				}
				if (seen.has(entry.id)) {
					errors.push(`${file}: 重复的坑 ID「${entry.id}」—— ID 永不复用`);
					continue;
				}
				seen.add(entry.id);
				pitfalls.push(entry);
			}
		}
		return { pitfalls, errors, warnings, files };
	});
}

/** 加载全部规则。 */
export function loadRules(kbRoot = KB_ROOT) {
	const dir = join(kbRoot, "rules");
	const files = listJsonlFiles(dir);
	return withCache("rules", dir, files, () => {
		const rules = [];
		const errors = [];
		const warnings = [];
		const seen = new Set();
		for (const file of files) {
			const { entries, errors: parseErrors } = parseJsonl(readFileSync(file, "utf8"), file);
			errors.push(...parseErrors);
			for (const entry of entries) {
				const entryErrors = validateEntry(entry, RULE_SCHEMA, entry?.id || "unknown");
				const cross = crossFieldChecks(entry, "rule");
				entryErrors.push(...cross.errors);
				warnings.push(...cross.warnings);
				if (entryErrors.length) {
					errors.push(...entryErrors.map((e) => `${file}: ${e}`));
					continue;
				}
				if (seen.has(entry.id)) {
					errors.push(`${file}: 重复的规则 ID「${entry.id}」`);
					continue;
				}
				seen.add(entry.id);
				rules.push(entry);
			}
		}
		return { rules, errors, warnings, files };
	});
}

/** 加载症状路由表。 */
export function loadSymptoms(kbRoot = KB_ROOT) {
	const file = join(kbRoot, "symptoms.json");
	if (!existsSync(file)) return { symptoms: { version: 1, routes: [] }, errors: [`缺少 ${file}`] };
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		return { symptoms: { version: 1, routes: [] }, errors: [`${file}: JSON 解析失败 —— ${error.message}`] };
	}
	const errors = validateEntry(parsed, SYMPTOM_SCHEMA, "symptoms");
	return { symptoms: parsed, errors };
}

/** 加载引擎版本锁（不存在返回 null，不算错误）。 */
export function loadEngineLock(kbRoot = KB_ROOT) {
	const file = join(kbRoot, "engine.lock.json");
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

/** 一次加载全部，返回统一结构。 */
export function loadKnowledgeBase(kbRoot = KB_ROOT) {
	const pitfalls = loadPitfalls(kbRoot);
	const rules = loadRules(kbRoot);
	const symptoms = loadSymptoms(kbRoot);
	return {
		pitfalls: pitfalls.pitfalls,
		rules: rules.rules,
		symptoms: symptoms.symptoms,
		engineLock: loadEngineLock(kbRoot),
		errors: [...pitfalls.errors, ...rules.errors, ...symptoms.errors],
		warnings: [...pitfalls.warnings, ...rules.warnings],
		files: { pitfalls: pitfalls.files, rules: rules.files },
	};
}

/** 按 ID 取坑。 */
export function getPitfall(id, kbRoot = KB_ROOT) {
	const { pitfalls } = loadPitfalls(kbRoot);
	return pitfalls.find((p) => p.id === id) || null;
}

/** 按 ID 取规则。 */
export function getRule(id, kbRoot = KB_ROOT) {
	const { rules } = loadRules(kbRoot);
	return rules.find((r) => r.id === id) || null;
}
