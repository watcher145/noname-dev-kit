/**
 * 翻译规范检查：
 *   1. _info 描述内部应使用中文引号 “”，不要混用英文双引号 ""（知识库 #47）。
 *   2. 描述内出现自身技能名引号引用（如 发动“潜翊”）时，应使用 ${get.poptip("...")}。
 */
import { lineOf, lineText } from "../code-mask.js";

export function check(code, file = "unknown") {
	const findings = [];
	const nameMap = new Map();
	const nameRe = /^[ \t]*["']?([a-zA-Z0-9_]+)["']?\s*:\s*["']([^"'\r\n]{2,12})["']\s*,?[ \t]*$/gm;
	let m;
	while ((m = nameRe.exec(code))) {
		if (!m[1].endsWith("_info")) nameMap.set(m[1], m[2]);
	}

	const infoRe = /^[ \t]*["']?([a-zA-Z0-9_]+)_info["']?\s*:\s*(?:`([\s\S]*?)`|'([^'\r\n]*)'|"([^"\r\n]*)")/gm;
	while ((m = infoRe.exec(code))) {
		const id = m[1];
		const body = m[2] ?? m[3] ?? m[4] ?? "";
		const line = lineOf(code, m.index);
		// 1. 英文引号检查（排除 ${...} 代码插值内部）
		const proseOnly = body.replace(/\$\{[^}]*\}/g, "");
		if (/"[^"]*"/.test(proseOnly)) {
			findings.push({
				line,
				kind: "translate-ascii-quote",
				message: `${id}_info 描述内部请使用中文引号 “”，不要混用英文双引号 ""`,
				text: lineText(code, line),
				file,
			});
		}
		// 2. 自引用技能名漏用 get.poptip
		const selfName = nameMap.get(id);
		if (selfName && proseOnly.includes(`“${selfName}”`) && !body.includes(`get.poptip("${id}")`) && !body.includes(`get.poptip('${id}')`)) {
			findings.push({
				line,
				kind: "translate-missing-poptip",
				message: `${id}_info 中引用了技能名「${selfName}」，应使用 \${get.poptip("${id}")} 以便悬停提示`,
				text: lineText(code, line),
				file,
			});
		}
	}
	return findings;
}

export const probe = {
	bad: `const tr = {\n\txxx_demo: "潜翊",\n\txxx_demo_info: \`其可对你发动“潜翊”。\`,\n};`,
	good: `const tr = {\n\txxx_demo: "潜翊",\n\txxx_demo_info: \`其可对你发动“\${get.poptip("xxx_demo")}”。\`,\n};`,
};

export const meta = {
	id: "R-translate-style",
	title: "翻译引号与 get.poptip 规范",
	severity: "warning",
	docs: ["技能开发知识库.md"],
};
