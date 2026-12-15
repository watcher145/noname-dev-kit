/**
 * backup 缺 filterOk 检查（对应 P-backup-filterok）。
 *
 * gameEvent.backup() 无条件重写 filterOk，其第一步用**原窗 filterCard** 校验
 * get.card()（印牌时是虚拟牌）——虚拟牌必然过不了「只认手牌实体牌」的原窗 filterCard，
 * 于是 filterOk 恒 false → game.check 的 ok=false → 确认按钮不渲染。
 *
 * 判定：对象里同时有 viewAs 与 filterCard:()=>false（或 selectCard:-1）却没有 filterOk。
 * 只在对象看起来是「无素材印牌 backup」时报。
 */
import { maskCode, lineOf, lineText } from "../code-mask.js";

export function check(code, file = "unknown") {
	const masked = maskCode(code);
	const findings = [];
	// 找 return { ... } 形式的 backup 返回体：定位含 viewAs 的对象字面量
	const re = /viewAs\s*:\s*\{/g;
	let m;
	while ((m = re.exec(masked))) {
		// 取该对象往后 1200 字符作为候选范围
		const window = masked.slice(m.index, m.index + 1200);
		if (!/filterCard\s*:\s*\(\s*\)\s*=>\s*false/.test(window) && !/filterCard\s*:\s*function\s*\(\s*\)\s*\{\s*return\s+false/.test(window)) continue;
		if (/filterOk\s*:/.test(window)) continue;
		// 必须看起来是 backup/印牌上下文（往前 800 字符里有 backup 或 isCard）
		const before = masked.slice(Math.max(0, m.index - 800), m.index);
		if (!/backup\s*\(/.test(before) && !/isCard\s*:\s*true/.test(window)) continue;
		const line = lineOf(code, m.index);
		findings.push({
			line,
			kind: "backup-missing-filterok",
			message:
				"印牌 backup 缺 filterOk: () => true —— backup 会用**原窗 filterCard** 校验虚拟牌，必然 false → 确认按钮不渲染（gameEvent.js:773-787 + game/index.js:6974-6977）",
			text: lineText(code, line),
			file,
		});
	}
	return findings;
}

export const meta = {
	id: "R-backup-filterok",
	title: "印牌 backup 缺 filterOk",
	severity: "error",
	docs: ["印牌类技能标准.md"],
};
