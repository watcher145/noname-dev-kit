/**
 * effectCount 额外结算排除检查（对应 P-effect-count-wuxie）。
 *
 * 修改 trigger.effectCount（额外结算一次）时，若未排除【无懈可击】/延时锦囊/装备牌，
 * 会导致【无懈可击】等不可额外结算的牌被重复结算（参考原生「同礼」tongli）。
 */
import { maskCode, lineOf, lineText } from "../code-mask.js";

export function check(code, file = "unknown") {
	const masked = maskCode(code);
	const findings = [];
	const re = /\b(?:trigger|event)\.effectCount\s*(?:\+\+|--|\+=|-=)/g;
	let m;
	while ((m = re.exec(masked))) {
		const line = lineOf(code, m.index);
		// 在当前作用域前后窗口内检查是否有牌型/牌名排除
		const windowStart = Math.max(0, m.index - 800);
		const windowEnd = Math.min(code.length, m.index + 400);
		const ctx = code.slice(windowStart, windowEnd);
		const hasFilter =
			/\bwuxie\b/.test(ctx) ||
			/get\.type2?\s*\(/.test(ctx) ||
			/get\.is\.damageCard/.test(ctx) ||
			/\.notarget\b/.test(ctx);
		if (hasFilter) continue;
		findings.push({
			line,
			kind: "effect-count-unfiltered",
			message: "修改 effectCount 额外结算时未见牌型/牌名排除（需排除【无懈可击】wuxie、装备牌、延时锦囊，参考原生「同礼」tongli）",
			text: lineText(code, line),
			file,
		});
	}
	return findings;
}

export const meta = {
	id: "R-effect-count-filter",
	title: "effectCount 额外结算牌型排除检查",
	severity: "warning",
	docs: ["技能开发知识库.md"],
};
