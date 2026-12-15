/**
 * cost 顶层自定义字段检查（对应 P-cost-result-passthrough）。
 *
 * 触发技的 cost 跑在独立子事件，content 是引擎另建的新事件（content.js:3740）。
 * cost 的 result 只有三个字段被透传：targets / cards / cost_data（content.js:3755-3760）。
 * 写在 event.result 顶层的自定义字段，content 里读不到。
 *
 * 判定：cost 函数体里 `event.result = { bool: ..., <自定义键>: ... }`，
 * 且自定义键不是 targets/cards/cost_data/bool。
 */
import { maskComments, lineOf, lineText } from "../code-mask.js";

const PASSTHROUGH = new Set(["bool", "targets", "cards", "cost_data"]);

export function check(code, file = "unknown") {
	const masked = maskComments(code);
	const findings = [];
	const re = /\b(?:async\s+)?cost\s*\(\s*\w+\s*(?:,\s*\w+){0,2}\s*\)\s*\{/g;
	let m;
	while ((m = re.exec(masked))) {
		const body = masked.slice(m.index, m.index + 1500);
		// 找 event.result = { ... } 的对象字面量内容
		const assign = /(\w+)\.result\s*=\s*\{/.exec(body);
		if (!assign) continue;
		const start = body.indexOf(assign[0]) + assign[0].length;
		// 取到配对的 }（简单深度计数）
		let braceDepth = 1;
		let i = start;
		while (i < body.length && braceDepth > 0) {
			if (body[i] === "{") braceDepth++;
			else if (body[i] === "}") braceDepth--;
			i++;
		}
		const objText = body.slice(start, i - 1);
		// 只扫**顶层**键：深度计数跳过嵌套对象内的键
		// （否则 `cost_data: { myData: 1 }` 里的 myData 会被误报成顶层自定义字段）
		const offenders = [];
		let keyDepth = 0;
		let tokenStart = -1;
		for (let j = 0; j < objText.length; j++) {
			const ch = objText[j];
			if (ch === "{" || ch === "[" || ch === "(") keyDepth++;
			else if (ch === "}" || ch === "]" || ch === ")") keyDepth--;
			else if (ch === "," && keyDepth === 0) tokenStart = j + 1;
			else if (ch === ":" && keyDepth === 0) {
				const segment = objText.slice(Math.max(0, tokenStart), j).trim();
				const keyMatch = /["']?([A-Za-z_$][\w$]*)["']?$/.exec(segment);
				if (keyMatch && !PASSTHROUGH.has(keyMatch[1])) offenders.push(keyMatch[1]);
				tokenStart = -1;
			}
		}
		if (!offenders.length) continue;
		const line = lineOf(code, m.index + assign.index);
		findings.push({
			line,
			kind: "cost-custom-field",
			message: `cost 把自定义字段 ${offenders.join(", ")} 写在 event.result 顶层 —— content 是引擎另建的新事件，只透传 targets/cards/cost_data，这些字段在 content 里读不到（content.js:3755-3760）。请装进 cost_data`,
			text: lineText(code, line),
			file,
		});
	}
	return findings;
}

export const meta = {
	id: "R-cost-passthrough",
	title: "cost 自定义字段未装 cost_data",
	severity: "error",
	docs: ["选择环节写法.md"],
};

export const probe = {
	bad: 'const skill = { async cost(event, trigger, player) { event.result = { bool: true, myData: 1 }; }, async content(event) { console.log(event.result.myData); } };',
	good: 'const skill = { async cost(event, trigger, player) { event.result = { bool: true, cost_data: { myData: 1 } }; }, async content(event) { console.log(event.cost_data.myData); } };',
};
