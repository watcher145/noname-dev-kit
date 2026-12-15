/**
 * 全角标点检查（对应 P-fullwidth-punctuation）。
 *
 * 代码区（字符串/注释/正则之外）不允许全角标点。
 * 字符串里的中文标点没问题 —— 靠 code-mask 区分。
 */
import { scanFullwidth, lineText } from "../code-mask.js";

export function check(code, file = "unknown") {
	return scanFullwidth(code, 20).map((hit) => ({
		line: hit.line,
		kind: "fullwidth-punctuation",
		message: `代码区出现全角标点「${hit.char}」（第 ${hit.line} 行第 ${hit.column} 列）—— 字符串里的中文标点没问题，但语法区必须用半角`,
		text: lineText(code, hit.line),
		file,
	}));
}

export const meta = {
	id: "R-fullwidth",
	title: "代码区全角标点",
	severity: "error",
	docs: [],
};
