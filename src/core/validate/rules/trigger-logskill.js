/**
 * 触发技 content 里手动 logSkill（对应 P-trigger-auto-logskill）。
 *
 * 触发技流程在 content 之前由引擎自动 logSkill（content.js:3731-3735，
 * 条件 info.popup != false && !info.direct），logSkill 会播 skillAnimation。
 * content 里再手动调 = 双动画/双日志。
 *
 * 判定：技能对象有 trigger（且不是 direct），content 函数体里调 logSkill。
 * 只报「看起来是触发技」的情况，避免误伤主动技（主动技在 useSkill 里自动 log）。
 */
import { maskCode, lineOf, lineText } from "../code-mask.js";

export function check(code, file = "unknown") {
	const masked = maskCode(code);
	const findings = [];
	// 找 trigger: { ... } 块的位置范围
	const triggerRanges = [];
	const triggerRe = /\btrigger\s*:\s*\{/g;
	let tm;
	while ((tm = triggerRe.exec(masked))) {
		triggerRanges.push([tm.index, tm.index + 300]);
	}
	if (!triggerRanges.length) return findings;

	// 找 content 函数
	const contentRe = /\b(?:async\s+)?content\s*\(\s*(\w+)\s*(?:,\s*(\w+))?\s*(?:,\s*(\w+))?\s*\)\s*\{/g;
	let m;
	while ((m = contentRe.exec(masked))) {
		// 该 content 是否落在某个 trigger 声明之后（同一技能对象内，12KB 窗口）
		const nearTrigger = triggerRanges.some(([start]) => m.index > start && m.index - start < 12000);
		if (!nearTrigger) continue;
		const body = masked.slice(m.index, m.index + 2000);
		const logMatch = /(\w+)\.logSkill\s*\(/.exec(body);
		if (!logMatch) continue;
		const line = lineOf(code, m.index + logMatch.index);
		findings.push({
			line,
			kind: "trigger-manual-logskill",
			message: "触发技 content 里手动调 logSkill —— 引擎已在 content 之前自动 logSkill 并播 skillAnimation（content.js:3731-3735），这里会播第二次",
			text: lineText(code, line),
			file,
		});
	}
	return findings;
}

export const meta = {
	id: "R-trigger-logskill",
	title: "触发技 content 手动 logSkill",
	severity: "warn",
	docs: ["坑-清单.md"],
};
