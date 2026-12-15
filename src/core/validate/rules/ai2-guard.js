/**
 * ai2 无参调用防御检查（对应 P-ai2-noarg）。
 *
 * 引擎在 selectTarget 的 range[1] == 0 时无参调用 check()（即 ai2），
 * 所以 ai2(target) 的 target 可能是 undefined。
 * 本规则找「ai2: function(target) { ... target.xxx ... }」且首行没有 target 防御的写法。
 */
import { maskCode, lineOf, lineText } from "../code-mask.js";

export function check(code, file = "unknown") {
	const masked = maskCode(code);
	const findings = [];
	const re = /ai2\s*:\s*function\s*\(\s*(\w+)\s*\)\s*\{/g;
	let m;
	while ((m = re.exec(masked))) {
		const param = m[1];
		const line = lineOf(code, m.index);
		// 取函数体前 300 字符
		const body = masked.slice(m.index, m.index + 300);
		const usesParam = new RegExp(`\\b${param}\\s*\\.`).test(body);
		if (!usesParam) continue;
		// 已有防御：if(!target) / target == null / target?. / typeof target
		const guarded =
			new RegExp(`if\\s*\\(\\s*!\\s*${param}\\b`).test(body) ||
			new RegExp(`${param}\\s*==\\s*(?:null|undefined|void 0)`).test(body) ||
			new RegExp(`${param}\\?\\.`).test(body) ||
			new RegExp(`typeof\\s+${param}`).test(body) ||
			new RegExp(`if\\s*\\(\\s*${param}\\s*&&`).test(body);
		if (guarded) continue;
		findings.push({
			line,
			kind: "ai2-no-guard",
			message: `ai2(${param}) 缺防御：selectTarget 的 range[1]==0 时引擎**无参**调用（ai/basic.js:196），${param} 会是 undefined`,
			text: lineText(code, line),
			file,
		});
	}
	return findings;
}

export const meta = {
	id: "R-ai2-guard",
	title: "ai2 无参调用防御",
	severity: "error",
	docs: ["选择环节写法.md"],
};
