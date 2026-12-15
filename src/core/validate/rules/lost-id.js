/**
 * 防丢 ID 检查（从 dsh-noname-kit 借鉴）。
 *
 * 覆盖写前比对：旧代码里定义、新代码里消失的内部 ID → 拒写。
 * 防止「整文件重写时不小心删掉别的技能」。
 *
 * ID 采集用遮罩后的正则（跳过字符串/注释），认三种形式：
 *   · 对象字面量键：  skill_id: { ... }  /  "skill_id": { ... }
 *   · lib.skill 赋值：lib.skill.skill_id = ...
 *   · translate 键：  "skill_id": "名字"
 */
import { maskCode } from "../code-mask.js";

/** 采集代码里定义的内部 ID。 */
export function collectDefinedIds(code) {
	const masked = maskCode(code);
	const ids = new Set();
	const patterns = [
		// 顶层对象键（行首缩进 + 标识符 + 冒号 + { 或 "）
		/^[ \t]*["']?([a-z][a-z0-9_]{2,60})["']?\s*:\s*\{/gm,
		// lib.skill.xxx = / lib.character.xxx = / lib.card.xxx =
		/\blib\.(?:skill|character|card|translate)\.([a-z][a-z0-9_]{2,60})\s*=/g,
		// translate 字符串键
		/^[ \t]*["']([a-z][a-z0-9_]{2,60})["']\s*:\s*["']/gm,
	];
	for (const re of patterns) {
		let m;
		while ((m = re.exec(masked))) ids.add(m[1]);
	}
	return ids;
}

/**
 * @param {string} oldCode
 * @param {string} newCode
 * @param {string[]} [declaredDeletes] 明确声明要删除的 ID
 * @returns {{lost:string[], added:string[]}}
 */
export function checkLostIds(oldCode, newCode, declaredDeletes = []) {
	const oldIds = collectDefinedIds(oldCode);
	const newIds = collectDefinedIds(newCode);
	const declared = new Set(declaredDeletes.map((d) => String(d).split(":").pop()));
	const lost = [...oldIds].filter((id) => !newIds.has(id) && !declared.has(id)).sort();
	const added = [...newIds].filter((id) => !oldIds.has(id)).sort();
	return { lost, added };
}

export const meta = {
	id: "R-lost-id",
	title: "覆盖写防丢 ID",
	severity: "error",
	docs: [],
};
