/**
 * getParent 真值陷阱检查（对应 P-getparent-truthy）。
 *
 * getParent(name) 未命中返回 {}（恒真值；forced 形式才返回 undefined，gameEvent.js:124）。
 * 所以 `if (!evt) return;` 永远不生效，必须核对 evt.name。
 */
import { maskComments, lineOf, lineText } from "../code-mask.js";

export function check(code, file = "unknown") {
	// ⚠️ 用 maskComments（保留字符串）：要匹配 getParent("xxx") 的字面量参数
	const masked = maskComments(code);
	const findings = [];
	// 找 const/let/var x = <something>.getParent("name")  然后 if (!x)
	const re = /(?:const|let|var)\s+(\w+)\s*=\s*[\w.?]*\.getParent\(\s*["'](\w+)["']\s*\)/g;
	let m;
	while ((m = re.exec(masked))) {
		const [, varName, parentName] = m;
		const after = masked.slice(m.index, m.index + 500);
		const hasNegGuard = new RegExp(`if\\s*\\(\\s*!\\s*${varName}\\s*\\)`).test(after);
		const hasNameCheck = new RegExp(`${varName}\\??\\.name\\s*[!=]==?\\s*["']${parentName}["']`).test(after);
		const hasForcedForm = /\.getParent\(\s*["']\w+["']\s*,\s*true\s*\)/.test(masked.slice(m.index, m.index + 120));
		if (hasNegGuard && !hasNameCheck && !hasForcedForm) {
			const line = lineOf(code, m.index);
			findings.push({
				line,
				kind: "getparent-truthy",
				message: `getParent("${parentName}") 未命中返回 {}（真值）—— \`if (!${varName})\` 永远不生效，必须核对 ${varName}?.name !== "${parentName}"`,
				text: lineText(code, line),
				file,
			});
		}
	}
	return findings;
}

export const meta = {
	id: "R-getparent-truthy",
	title: "getParent 真值陷阱",
	severity: "error",
	docs: ["坑-清单.md"],
};
