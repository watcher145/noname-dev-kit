/**
 * 触发技 filter 用 event.name 判时机名（对应 P-filter-triggername）。
 *
 * trigger 多时机时 event 是宿主事件：dieAfter 时 event.name 是 "die"、
 * phaseAfter 时是 "phase"、roundStart 时是 "phase"。
 * 只有 filter 第 3 参（triggername）才是 "dieAfter"/"phaseAfter"。
 *
 * 判定：filter(event, player) 形参只有两个（或第一个形参名叫 event），
 * 且函数体里把 event.name 与 "xxxAfter"/"xxxBegin"/"xxxStart" 比较。
 */
import { maskComments, lineOf, lineText } from "../code-mask.js";

const TRIGGER_SUFFIX = /(?:After|Begin|Start|End)$/;

export function check(code, file = "unknown") {
	// ⚠️ 必须用 maskComments（保留字符串），不能 maskCode ——
	//    规则要匹配 `event.name === "dieAfter"` 的字面量，maskCode 会把它抹掉（假阴性）
	const masked = maskComments(code);
	const findings = [];
	// filter(event, player) { ... event.name === "xxxAfter" ... }
	const re = /\bfilter\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*\{/g;
	let m;
	while ((m = re.exec(masked))) {
		const eventParam = m[1];
		const body = masked.slice(m.index, m.index + 900);
		const nameCompare = new RegExp(`\\b${eventParam}\\.name\\s*[!=]==?\\s*["'](\\w+)["']`).exec(body);
		if (!nameCompare) continue;
		if (!TRIGGER_SUFFIX.test(nameCompare[1])) continue;
		const line = lineOf(code, m.index);
		findings.push({
			line,
			kind: "filter-uses-event-name",
			message: `filter 只有两个形参却用 ${eventParam}.name === "${nameCompare[1]}" 判时机 —— ${eventParam} 是宿主事件（name 是 "die"/"phase" 等），时机名要用 filter 第 3 参 triggername`,
			text: lineText(code, line),
			file,
		});
	}
	return findings;
}

export const meta = {
	id: "R-filter-triggername",
	title: "filter 用 event.name 判时机",
	severity: "error",
	docs: ["坑-清单.md"],
};
