/**
 * mod 回调返回值契约检查（对应 P-mod-undefined）。
 *
 * checkMod 只写回**非 undefined** 的返回值（game/index.js:8470-8496）。
 * 所以：
 *   · 想放行必须 return true（短路牌自身 filterTarget）
 *   · 想不管必须显式 return "unchanged"
 *   · return; / 不 return = 不写回（走后续链，语义既不是放行也不是拒绝）
 *
 * 本规则只报「最可能写错」的情况：
 * unchanged 哨兵型 mod 键里，函数体有 return true 却没有 return "unchanged" 兜底，
 * 且存在裸 return; —— 说明作者在「放行」与「不管」之间摇摆。
 */
import { maskComments, lineOf, lineText } from "../code-mask.js";

const SENTINEL_KEYS = ["playerEnabled", "targetEnabled", "cardUsable", "targetInRange", "selectTarget", "attackRange", "cardEnabled2", "cardSavable"];

export function check(code, file = "unknown") {
	// ⚠️ 用 maskComments（保留字符串）：要匹配 return "unchanged" 的字面量
	const masked = maskComments(code);
	const findings = [];
	for (const key of SENTINEL_KEYS) {
		const re = new RegExp(`\\b${key}\\s*\\([^)]*\\)\\s*\\{`, "g");
		let m;
		while ((m = re.exec(masked))) {
			const body = masked.slice(m.index, m.index + 600);
			const hasReturnTrue = /return\s+true\b/.test(body);
			const hasUnchanged = /return\s+["']unchanged["']/.test(body);
			const hasBareReturn = /return\s*;/.test(body);
			const hasReturnFalse = /return\s+false\b/.test(body);
			// 只有「有 return true 但既无 unchanged 也无 false 兜底」才报：
			// 此时函数在某些分支返回 undefined（不写回），语义不确定。
			if (hasReturnTrue && !hasUnchanged && !hasReturnFalse && !hasBareReturn) continue;
			if (hasReturnTrue && !hasUnchanged && hasBareReturn) {
				const line = lineOf(code, m.index);
				findings.push({
					line,
					kind: "mod-bare-return",
					message: `mod.${key} 里混用了 return true 与裸 return; —— 裸 return 是「不写回」不是「不管」，不管要显式 return "unchanged"`,
					text: lineText(code, line),
					file,
				});
			}
		}
	}
	return findings;
}

export const meta = {
	id: "R-mod-return",
	title: "mod 回调返回值契约",
	severity: "warn",
	docs: ["mod键总表.md"],
};
