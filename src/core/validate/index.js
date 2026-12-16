/**
 * 校验器运行器 + 探针机制。
 *
 * 探针机制（ESLint 模型）：每条规则必须能区分正例与反例。
 *   · 反例（bad）必须报出至少一条
 *   · 正例（good）必须零报告
 * 任何一条不满足 ⇒ 该规则视为**未验证**，不得作为门禁使用。
 *
 * 依据：技能工作流/test/自检指南.md 记录了 4 条「满足全部四条标准却全错」的规则
 * （匹配方式写错导致假阴性/假阳性）。探针是唯一能挡住这类错误的机制。
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { parse } from "acorn";

const HERE = dirname(fileURLToPath(import.meta.url));
const RULES_DIR = join(HERE, "rules");

/** 规则模块表（静态导入，避免动态 import 在某些环境的时序问题）。 */
import * as aiParamType from "./rules/ai-param-type.js";
import * as ai2Guard from "./rules/ai2-guard.js";
import * as backupFilterOk from "./rules/backup-filterok.js";
import * as modReturn from "./rules/mod-return.js";
import * as getParentTruthy from "./rules/getparent-truthy.js";
import * as fullwidth from "./rules/fullwidth.js";
import * as filterTriggername from "./rules/filter-triggername.js";
import * as triggerLogSkill from "./rules/trigger-logskill.js";
import * as costPassthrough from "./rules/cost-passthrough.js";
import * as esmImport from "./rules/esm-import.js";
import * as lostId from "./rules/lost-id.js";
import * as effectCountFilter from "./rules/effect-count-filter.js";
import * as translateStyle from "./rules/translate-style.js";

export const RULES = [
	aiParamType,
	ai2Guard,
	backupFilterOk,
	modReturn,
	getParentTruthy,
	fullwidth,
	filterTriggername,
	triggerLogSkill,
	costPassthrough,
	esmImport,
	effectCountFilter,
	translateStyle,
];

export const RULES_BY_ID = new Map(RULES.map((r) => [r.meta.id, r]));

/**
 * 跑单条规则。
 * @returns {Array<object>} findings
 */
export function runRule(ruleModule, code, file) {
	if (typeof ruleModule.check !== "function") return [];
	try {
		return ruleModule.check(code, file) || [];
	} catch (error) {
		return [{ line: 0, kind: "rule-crashed", message: `规则 ${ruleModule.meta?.id} 自身崩溃：${error.message}`, file }];
	}
}

/**
 * 校验一段代码。
 * @param {string} code
 * @param {object} [options]
 * @param {string} [options.file]
 * @param {string[]} [options.only] 只跑这些规则 ID
 * @returns {{findings:object[], byRule:Record<string,object[]>}}
 */
export function checkSyntax(code, file = "unknown") {
	let lastErr = null;
	for (const sourceType of ["module", "script"]) {
		try {
			parse(code, { ecmaVersion: "latest", sourceType });
			return [];
		} catch (e) {
			lastErr = e;
		}
	}
	return [{
		line: lastErr?.loc?.line || 0,
		kind: "syntax-error",
		rule: "syntax-error",
		severity: "error",
		message: `JS 语法错误：${lastErr?.message || "无法解析"}`,
		file,
	}];
}

export function validateCode(code, options = {}) {
	const { file = "unknown", only, skipSyntax = false } = options;
	const findings = [];
	const byRule = {};
	if (!skipSyntax && (!only || only.includes("syntax-error"))) {
		const syn = checkSyntax(code, file);
		byRule["syntax-error"] = syn;
		findings.push(...syn);
	}
	for (const rule of RULES) {
		if (only && !only.includes(rule.meta.id)) continue;
		const hits = runRule(rule, code, file);
		byRule[rule.meta.id] = hits;
		findings.push(...hits.map((h) => ({ ...h, rule: rule.meta.id, severity: rule.meta.severity })));
	}
	return { findings, byRule };
}

/**
 * 校验文件。
 */
export function validateFile(filePath, options = {}) {
	let code;
	try {
		code = readFileSync(filePath, "utf8");
	} catch (error) {
		return { findings: [{ line: 0, kind: "read-failed", message: `读取失败：${error.message}`, file: filePath, rule: "io", severity: "error" }], byRule: {} };
	}
	return validateCode(code, { ...options, file: filePath });
}

/**
 * 递归校验目录。
 */
export function validateDir(dir, options = {}) {
	const files = [];
	const walk = (d) => {
		if (!existsSync(d)) return;
		for (const name of readdirSync(d)) {
			if (name === "node_modules" || name === ".git" || name === "backup") continue;
			const full = join(d, name);
			const st = statSync(full);
			if (st.isDirectory()) walk(full);
			else if (/\.(?:js|mjs|cjs)$/.test(name) && !name.endsWith(".min.js")) files.push(full);
		}
	};
	walk(dir);
	const findings = [];
	const byFile = {};
	for (const file of files) {
		const result = validateFile(file, options);
		byFile[file] = result.findings;
		findings.push(...result.findings);
	}
	return { findings, byFile, fileCount: files.length };
}

/**
 * 探针自检：验证每条规则能区分正反例。
 * @returns {{ok:boolean, results:Array<{id:string, badHit:boolean, goodClean:boolean, ok:boolean, detail:string}>}}
 */
export function verifyProbes(kb) {
	const results = [];
	const pitfalls = kb?.pitfalls || [];
	// 收集「有 detector 且有 probe」的条目
	const probes = [];
	for (const p of pitfalls) {
		if (!p.probe || !p.detector) continue;
		probes.push({ id: p.id, detector: p.detector, probe: p.probe });
	}
	// 规则自带的探针（规则模块可导出 probe）
	for (const rule of RULES) {
		if (rule.probe) probes.push({ id: rule.meta.id, detector: rule.meta.id, probe: rule.probe, isRule: true });
	}

	for (const item of probes) {
		const ruleId = item.isRule ? item.detector : detectorToRuleId(item.detector);
		const rule = RULES_BY_ID.get(ruleId);
		if (!rule) {
			results.push({ id: item.id, badHit: false, goodClean: false, ok: false, detail: `找不到规则模块 ${ruleId}（detector: ${item.detector}）` });
			continue;
		}
		// 探针是片段，需要包成可解析的上下文
		const badCode = wrapProbe(item.probe.bad);
		const goodCode = wrapProbe(item.probe.good);
		const badHits = runRule(rule, badCode, "probe-bad");
		const goodHits = runRule(rule, goodCode, "probe-good");
		const badHit = badHits.length > 0;
		const goodClean = goodHits.length === 0;
		results.push({
			id: item.id,
			badHit,
			goodClean,
			ok: badHit && goodClean,
			detail: badHit && goodClean ? "正反例区分正确" : `反例命中=${badHit}（应 true）正例干净=${goodClean}（应 true）`,
		});
	}
	return { ok: results.every((r) => r.ok), results };
}

/** detector 路径 → 规则 ID（约定：rules/<name>.js ↔ R-<name>）。 */
function detectorToRuleId(detector) {
	const base = detector.split(/[\\/]/).pop().replace(/\.js$/, "");
	return `R-${base}`;
}

/** 把探针片段包成能独立解析的代码。 */
function wrapProbe(snippet) {
	const trimmed = String(snippet || "").trim();
	// 已是完整定义（技能对象 / 变量声明 / 函数声明）→ 原样
	if (/^(?:const|let|var|function|export|import)\b/.test(trimmed)) return trimmed;
	if (/^\{/.test(trimmed)) return `const skill = ${trimmed};`;
	// 语句（含 await 或调用）→ 包进 async 函数并给足上下文标识符，
	// 这样探针里的 event/player/target/p 等自由变量不会变成语法错误。
	return `async function probe(event, trigger, player, target, p, skill, cond1, cond2, cur) {\n${trimmed}\n}`;
}

export { lostId };
