/**
 * 知识库文档生成器：JSONL（单一事实来源）→ Markdown（人类阅读）。
 *
 * 铁律：**禁止手写 MD**。改知识只改 kb/*.jsonl，跑 `kb build` 重新生成。
 * 这样保证「模型查的数据」与「人读的文档」永不漂移。
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadKnowledgeBase, KB_ROOT } from "../kb/load.js";

const SEVERITY_LABEL = {
	crash: "崩溃",
	logic: "逻辑",
	present: "呈现",
	perf: "性能",
	info: "信息",
};

/** 生成坑清单 MD。 */
export function renderPitfalls(kb) {
	const lines = [];
	lines.push("# 坑-清单（自动生成）");
	lines.push("");
	lines.push("> ⚠️ **本文件由 `noname-kit kb build` 从 `kb/pitfalls/*.jsonl` 生成，禁止手写。**");
	lines.push("> 改知识请改 JSONL 源文件；本文件只用于人类阅读，模型应通过 `noname_kb_search` / `noname_triage` 查询。");
	lines.push(`> 共 ${kb.pitfalls.length} 条（精校 ${kb.pitfalls.filter((p) => !p.migrated).length} / 迁移 ${kb.pitfalls.filter((p) => p.migrated).length}）。`);
	lines.push("");

	// 症状速查表
	lines.push("## 症状速查表");
	lines.push("");
	lines.push("| 症状关键词 | 优先怀疑 | 文档 |");
	lines.push("|---|---|---|");
	for (const route of kb.symptoms.routes || []) {
		const match = route.match.slice(0, 4).join(" / ");
		const pitfalls = (route.pitfalls || []).join(", ") || "—";
		const docs = (route.docs || []).join(", ") || "—";
		lines.push(`| ${match} | ${pitfalls} | ${docs} |`);
	}
	lines.push("");

	// 按严重度分组
	const bySeverity = new Map();
	for (const p of kb.pitfalls) {
		const key = p.severity || "info";
		if (!bySeverity.has(key)) bySeverity.set(key, []);
		bySeverity.get(key).push(p);
	}

	for (const severity of ["crash", "logic", "present", "perf", "info"]) {
		const list = bySeverity.get(severity);
		if (!list?.length) continue;
		lines.push(`## ${SEVERITY_LABEL[severity]}类（${list.length}）`);
		lines.push("");
		for (const p of list) {
			lines.push(`### ${p.id} · ${p.title}`);
			lines.push("");
			lines.push(`**症状**：${p.symptoms.join("；")}`);
			lines.push("");
			lines.push(`**根因**：${p.cause}`);
			lines.push("");
			lines.push(`**修复**：${p.fix}`);
			lines.push("");
			if (p.evidence?.length) {
				lines.push("**引擎证据**：");
				for (const ev of p.evidence) {
					lines.push(`- \`${ev.file}\`${ev.symbol ? ` 的 \`${ev.symbol}\`` : ""}${ev.line ? `（约 ${ev.line} 行）` : ""}${ev.note ? ` —— ${ev.note}` : ""}`);
				}
				lines.push("");
			}
			if (p.probe) {
				lines.push("**探针**：");
				lines.push("```js");
				lines.push(`// ✗ 反例\n${p.probe.bad}`);
				lines.push("");
				lines.push(`// ✓ 正例\n${p.probe.good}`);
				lines.push("```");
				lines.push("");
				if (p.probe.note) {
					lines.push(`> ${p.probe.note}`);
					lines.push("");
				}
			}
			if (p.detector) {
				lines.push(`**机器检查**：\`${p.detector}\``);
				lines.push("");
			}
			if (p.related?.length) {
				lines.push(`**相关**：${p.related.join(", ")}`);
				lines.push("");
			}
		}
	}

	return lines.join("\n");
}

/** 生成规则清单 MD。 */
export function renderRules(kb) {
	const lines = [];
	lines.push("# 校验规则清单（自动生成）");
	lines.push("");
	lines.push("> ⚠️ 由 `noname-kit kb build` 从 `kb/rules/*.jsonl` 生成，禁止手写。");
	lines.push(`> 共 ${kb.rules.length} 条。`);
	lines.push("");
	lines.push("| ID | 标题 | 级别 | 检查什么 | 机器检查 |");
	lines.push("|---|---|---|---|---|");
	for (const r of kb.rules) {
		lines.push(`| ${r.id} | ${r.title} | ${r.severity || "error"} | ${r.check} | ${r.detector || "—"} |`);
	}
	lines.push("");
	return lines.join("\n");
}

/** 写全部生成物。 */
export function buildDocs(kbRoot = KB_ROOT, outDir = join(kbRoot, "..", "docs")) {
	const kb = loadKnowledgeBase(kbRoot);
	mkdirSync(outDir, { recursive: true });
	const pitfallsMd = renderPitfalls(kb);
	const rulesMd = renderRules(kb);
	writeFileSync(join(outDir, "坑-清单.md"), pitfallsMd, "utf8");
	writeFileSync(join(outDir, "校验规则.md"), rulesMd, "utf8");
	return {
		ok: kb.errors.length === 0,
		errors: kb.errors,
		warnings: kb.warnings,
		written: [join(outDir, "坑-清单.md"), join(outDir, "校验规则.md")],
		stats: { pitfalls: kb.pitfalls.length, rules: kb.rules.length, routes: kb.symptoms.routes.length },
	};
}
