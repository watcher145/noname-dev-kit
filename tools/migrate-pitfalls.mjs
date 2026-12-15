/**
 * 迁移脚本：把 技能工作流/docs/坑-清单.md 的表格条目转成结构化 JSONL。
 *
 * 用法：
 *   node tools/migrate-pitfalls.mjs <坑-清单.md> <输出.jsonl>
 *
 * 设计原则：
 *   · 机械提取能机械提取的（ID / 标题 / 正确做法 / 根因 / 引擎证据）
 *   · 机械提取不了的（symptoms）用标题 + 关键词兜底，标记 migrated:true 供人工校对
 *   · 不生成 probe —— 无 detector 的条目不需要探针；有 detector 的必须人工补
 */
import { readFileSync, writeFileSync } from "node:fs";

const [, , srcPath, outPath] = process.argv;
if (!srcPath || !outPath) {
	console.error("用法：node tools/migrate-pitfalls.mjs <坑-清单.md> <输出.jsonl>");
	process.exit(1);
}

const text = readFileSync(srcPath, "utf8");
const lines = text.split(/\r?\n/);

/** 拆表格行：处理转义竖线与单元格内的代码。 */
function splitRow(line) {
	const cells = [];
	let current = "";
	let inCode = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (ch === "`") inCode = !inCode;
		if (ch === "|" && !inCode) {
			cells.push(current);
			current = "";
			continue;
		}
		current += ch;
	}
	cells.push(current);
	// 去掉首尾空单元（行首行尾的 |）
	if (cells[0].trim() === "") cells.shift();
	if (cells[cells.length - 1].trim() === "") cells.pop();
	return cells.map((c) => c.trim());
}

/** 提取引擎证据：形如 noname/xxx.js:123 或 character/xxx.js:123。 */
function extractEvidence(cell) {
	const out = [];
	const seen = new Set();
	const re = /((?:noname|character|card|mode|extension)\/[\w./-]+\.js):(\d+)/g;
	let m;
	while ((m = re.exec(cell))) {
		const key = `${m[1]}:${m[2]}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ file: m[1], symbol: "", line: Number(m[2]), note: "迁移自动提取，symbol 待人工补" });
	}
	return out;
}

/** 清理 markdown 装饰。 */
function clean(cell) {
	return cell
		.replace(/^❌\s*/, "")
		.replace(/^✅\s*/, "")
		.replace(/<br\s*\/?>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** 从标题与正文里抽症状关键词。 */
function deriveSymptoms(title, fix, cause) {
	const symptoms = [title];
	const corpus = `${fix} ${cause}`;
	// 「症状」类句式里常带「表现为」「症状=」等
	const m = corpus.match(/(?:症状|表现为|现象)[=：:]\s*([^。；;]{4,60})/);
	if (m) symptoms.push(m[1].trim());
	// 常见症状词
	for (const kw of ["不触发", "不发动", "没反应", "崩溃", "TypeError", "ReferenceError", "双动画", "没日志", "无限循环", "卡住", "看不到", "没效果", "误报"]) {
		if (corpus.includes(kw) && !symptoms.some((s) => s.includes(kw))) symptoms.push(kw);
	}
	return symptoms.slice(0, 6);
}

const entries = [];
const skipped = [];

for (let i = 0; i < lines.length; i++) {
	const line = lines[i];
	if (!line.startsWith("|")) continue;
	const cells = splitRow(line);
	if (cells.length < 2) continue;
	// 表头 / 分隔行
	if (/^[-:\s]+$/.test(cells[0])) continue;
	if (cells[0] === "陷阱" || cells[0].includes("---")) continue;

	const first = cells[0];
	// 形如「P02 · 标题」或「P02 · 标题 | 正确做法 | 根因」
	const idMatch = first.match(/^P(\d+)\s*[·•]\s*(.+)$/);
	if (!idMatch) {
		if (first.length > 4) skipped.push({ line: i + 1, reason: "无 P 编号", text: first.slice(0, 60) });
		continue;
	}
	const num = idMatch[1].padStart(2, "0");
	const title = clean(idMatch[2]);
	const fix = clean(cells[1] || "");
	const cause = cells.length >= 3 ? clean(cells[2] || "") : "";
	if (!fix) {
		skipped.push({ line: i + 1, reason: "缺正确做法列", text: title.slice(0, 60) });
		continue;
	}

	entries.push({
		id: `P-legacy-${num}`,
		title,
		severity: /崩溃|TypeError|ReferenceError|SyntaxError/.test(`${title} ${fix} ${cause}`) ? "crash" : "logic",
		symptoms: deriveSymptoms(title, fix, cause),
		cause: cause || `（迁移条目，原文未单列根因）${fix.slice(0, 80)}`,
		fix,
		evidence: extractEvidence(`${first} ${cells.slice(1).join(" ")}`),
		applies: {},
		tags: ["legacy", "迁移"],
		migrated: true,
		source: `${srcPath.split(/[\\/]/).pop()}:${i + 1}`,
	});
}

const header = `# 由 tools/migrate-pitfalls.mjs 从 ${srcPath.split(/[\\/]/).pop()} 迁移生成
# migrated:true 的条目 symptoms 由标题兜底，需人工校对；evidence[].symbol 待补
# 共 ${entries.length} 条
`;
writeFileSync(outPath, header + entries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");

console.log(`迁移 ${entries.length} 条 → ${outPath}`);
if (skipped.length) {
	console.log(`跳过 ${skipped.length} 行：`);
	for (const s of skipped.slice(0, 10)) console.log(`  ${s.line}: ${s.reason} —— ${s.text}`);
}
