/**
 * AI 回调参数类型检查（对应 P-ai-param-button / P-ai-param-card / P-choose-target-param）。
 *
 * 引擎契约（已核实）：
 *   · button 型 API（chooseButton / chooseCardButton / choosePlayerCard / gainPlayerCard）
 *     → ai 回调参数是 button，牌在 button.link
 *   · card 型 API（chooseCard / chooseToDiscard / chooseToUse / chooseToRespond / chooseToGain）
 *     → ai 回调参数是牌本身
 *   · chooseTarget → ai 回调参数是玩家
 *   · chooseControl → ai 必须返回选项字符串（不是下标）
 *
 * 判定方法：从 `.set("ai", ...)` 位置向上找最近的 API 调用名。
 * 这不是精确 AST 分析，但覆盖了技能代码里绝大多数写法；
 * 找不到 API 归属的不报告（宁可漏报也不误报）。
 */
import { maskComments, lineOf, lineText } from "../code-mask.js";

const BUTTON_APIS = ["chooseCardButton", "choosePlayerCard", "gainPlayerCard", "chooseButton"];
const CARD_APIS = ["chooseToDiscard", "chooseToRespond", "chooseToDiscard2", "chooseCard", "chooseToUse", "chooseToGain"];
const TARGET_APIS = ["chooseTarget"];
const CONTROL_APIS = ["chooseControl"];

const ALL_APIS = [...BUTTON_APIS, ...CARD_APIS, ...TARGET_APIS, ...CONTROL_APIS];

/** 从 index 向上找最近的 API 名（最多回溯 40 行）。 */
function findApi(masked, index) {
	const start = Math.max(0, index - 3000);
	const window = masked.slice(start, index);
	let best = null;
	let bestPos = -1;
	for (const api of ALL_APIS) {
		// 必须后面紧跟 ( 或空白+(
		const re = new RegExp(`\\b${api}\\s*\\(`, "g");
		let m;
		while ((m = re.exec(window))) {
			if (m.index > bestPos) {
				bestPos = m.index;
				best = api;
			}
		}
	}
	return best;
}

/**
 * @returns {Array<{line:number, api:string, param:string, kind:string, message:string, text:string}>}
 */
export function check(code, file = "unknown") {
	// ⚠️ 必须用 maskComments（保留字符串）：规则要匹配 `.set("ai", ...)` 的字面量，
	//    maskCode 会把 "ai" 抹成空格导致永远匹配不上（假阴性）。
	const masked = maskComments(code);
	const findings = [];
	// 匹配 .set("ai", (param) => ...) 或 .set("ai", param => ...) 或 .set("ai", function (param) {...})
	const re = /\.set\(\s*["']ai["']\s*,\s*(?:\(\s*(\w+)\s*\)|(\w+))\s*=>/g;
	let m;
	while ((m = re.exec(masked))) {
		const param = m[1] || m[2];
		const api = findApi(masked, m.index);
		if (!api) continue;
		const line = lineOf(code, m.index);
		// 取回调体（往后 400 字符，遮罩后）
		const body = masked.slice(m.index, m.index + 400);

		const isButton = BUTTON_APIS.includes(api);
		const isCard = CARD_APIS.includes(api);
		const isTarget = TARGET_APIS.includes(api);
		const isControl = CONTROL_APIS.includes(api);

		const usesLink = new RegExp(`\\b${param}\\.link\\b`).test(body);

		if (isButton && !usesLink && new RegExp(`\\bget\\.(?:value|number|name|suit|type|order|useful)\\(\\s*${param}\\b`).test(body)) {
			findings.push({
				line,
				api,
				param,
				kind: "button-api-missing-link",
				message: `${api} 的 ai 回调参数是 **button**，牌在 ${param}.link —— 这里把 ${param} 直接当牌用了`,
				text: lineText(code, line),
				file,
			});
		}
		if (isCard && usesLink) {
			findings.push({
				line,
				api,
				param,
				kind: "card-api-using-link",
				message: `${api} 的 ai 回调参数就是**牌本身**，没有 .link —— ${param}.link 是 undefined`,
				text: lineText(code, line),
				file,
			});
		}
		if (isTarget && usesLink) {
			findings.push({
				line,
				api,
				param,
				kind: "target-api-using-link",
				message: `chooseTarget 的 ai 回调参数是**玩家**，没有 .link`,
				text: lineText(code, line),
				file,
			});
		}
		if (isControl && /return\s+\d+\s*[;,]?\s*$/.test(body.split("\n")[0] || "")) {
			findings.push({
				line,
				api,
				param,
				kind: "control-ai-returns-index",
				message: `chooseControl 的 ai 必须返回**选项字符串**，不是下标`,
				text: lineText(code, line),
				file,
			});
		}
	}
	return findings;
}

export const meta = {
	id: "R-ai-param-type",
	title: "AI 回调参数类型",
	severity: "error",
	docs: ["选择环节写法.md"],
};
