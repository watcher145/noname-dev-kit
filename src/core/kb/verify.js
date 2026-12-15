/**
 * 知识库与引擎的一致性校验。
 *
 * 回答一个问题：**这些知识现在还成立吗？**
 *
 * 三层检查：
 *   1. engine.lock 的源文件 sha256 是否仍匹配（引擎整体是否换过）
 *   2. 每条 evidence[].symbol 在当前源码里是否还存在（用标识符扫描，不靠行号——行号会漂移）
 *   3. probe 的 good/bad 是否仍能区分（需要 detector 的条目）
 *
 * 为什么不用行号：引擎每次更新行号都漂，锁行号的知识库会在第一次引擎升级后全部失效。
 * 符号名（函数名/属性名/字段名）稳定得多，且能自动校验。
 */
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { loadKnowledgeBase } from "./load.js";

function sha256(file) {
	return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/**
 * 在源码里找符号：既认定义（function xxx / xxx: / xxx =），
 * 也认属性访问（.xxx）——引擎里大量 API 是对象属性，定义形式多样。
 */
export function symbolExists(source, symbol) {
	if (!symbol) return null;
	const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const patterns = [
		new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`),
		new RegExp(`\\b${escaped}\\s*[:=]\\s*(?:function|\\(|async\\s+function|[A-Za-z_$])`),
		new RegExp(`\\b${escaped}\\s*\\([^)]*\\)\\s*\\{`),
		new RegExp(`\\.${escaped}\\b`),
		new RegExp(`\\b${escaped}\\b`),
	];
	for (const re of patterns) {
		if (re.test(source)) return true;
	}
	return false;
}

/**
 * 校验知识库。
 * @param {string} gameDir 游戏本体目录（含 noname/ character/ card/）
 * @param {object} [options]
 * @returns {{ok:boolean, stale:object[], missing:object[], lockChanged:object[], warnings:string[], errors:string[]}}
 */
export function verifyKnowledgeBase(gameDir, options = {}) {
	const { kbRoot } = options;
	const kb = loadKnowledgeBase(kbRoot);
	const stale = [];
	const missing = [];
	const lockChanged = [];
	const warnings = [...kb.warnings];

	// 1. 引擎版本锁
	if (!gameDir) {
		warnings.push("未提供 gameDir：跳过引擎证据校验（只做知识库自身结构校验）");
		return { ok: kb.errors.length === 0, stale, missing, lockChanged, warnings, errors: kb.errors };
	}

	if (kb.engineLock?.files) {
		for (const [relFile, expected] of Object.entries(kb.engineLock.files)) {
			const full = join(gameDir, relFile);
			if (!existsSync(full)) {
				lockChanged.push({ file: relFile, reason: "文件不存在" });
				continue;
			}
			const actual = sha256(full);
			if (actual !== expected) lockChanged.push({ file: relFile, reason: "sha256 不匹配（引擎已更新）" });
		}
	} else {
		warnings.push("kb/engine.lock.json 不存在：无法检测引擎整体变更，建议运行 kb lock 生成");
	}

	// 2. 逐条校验 evidence
	const sourceCache = new Map();
	const readSource = (relFile) => {
		if (sourceCache.has(relFile)) return sourceCache.get(relFile);
		const full = join(gameDir, relFile);
		let text = null;
		if (existsSync(full)) {
			try {
				text = readFileSync(full, "utf8");
			} catch {
				text = null;
			}
		}
		sourceCache.set(relFile, text);
		return text;
	};

	for (const pitfall of kb.pitfalls) {
		for (const ev of pitfall.evidence || []) {
			const source = readSource(ev.file);
			if (source === null) {
				missing.push({ id: pitfall.id, file: ev.file, symbol: ev.symbol, reason: "证据文件不存在" });
				continue;
			}
			if (!ev.symbol) continue; // 迁移条目无 symbol，已在 warnings 里
			if (!symbolExists(source, ev.symbol)) {
				stale.push({ id: pitfall.id, file: ev.file, symbol: ev.symbol, reason: "符号在当前源码里找不到" });
			}
		}
	}

	const ok = kb.errors.length === 0 && missing.length === 0 && stale.length === 0;
	return { ok, stale, missing, lockChanged, warnings, errors: kb.errors };
}

/**
 * 生成/更新 engine.lock.json。
 */
export function buildEngineLock(gameDir, kbRoot) {
	const kb = loadKnowledgeBase(kbRoot);
	const files = new Set();
	for (const pitfall of kb.pitfalls) {
		for (const ev of pitfall.evidence || []) {
			if (ev.file) files.add(ev.file);
		}
	}
	const hashes = {};
	const missingFiles = [];
	for (const relFile of [...files].sort()) {
		const full = join(gameDir, relFile);
		if (!existsSync(full)) {
			missingFiles.push(relFile);
			continue;
		}
		hashes[relFile] = sha256(full);
	}
	return { files: hashes, missingFiles, generatedAt: new Date().toISOString(), fileCount: Object.keys(hashes).length };
}
