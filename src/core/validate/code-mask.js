/**
 * 代码掩码：标记哪些字符在字符串/注释/正则字面量内。
 *
 * 为什么必须：几乎所有源码级检查（找 API 调用、找全角标点、找裸标识符）
 * 都会在字符串与注释里产生误报。掩码是这些检查的共同前置。
 *
 * 正则字面量判定：'/' 是正则起点还是除号，看前一个有效字符
 * （运算符/开括号/行首 = 正则起点）。这是 JS 词法分析的实用近似，
 * 覆盖了技能代码里 99% 的情况。
 */

const FULLWIDTH = /[，。；：？！“”‘’【】（）〈〉《》、※]/;

/** 判断位置 i 的 '/' 是否为正则字面量起点。 */
function isRegexStart(code, i) {
	let k = i - 1;
	while (k >= 0 && (code[k] === " " || code[k] === "\t")) k--;
	if (k < 0) return true;
	return code[k] === "\n" || "(,=:[!&|?{};+-*%<>~^".includes(code[k]);
}

/**
 * 构建掩码。
 * @returns {Uint8Array} mask[i] === 1 表示该字符在字符串/注释/正则内
 */
export function buildCodeMask(code) {
	const mask = new Uint8Array(code.length);
	let i = 0;
	while (i < code.length) {
		const c = code[i];
		const n = code[i + 1];
		if (c === "/" && n === "/") {
			while (i < code.length && code[i] !== "\n") mask[i++] = 1;
		} else if (c === "/" && n === "*") {
			mask[i++] = 1;
			mask[i++] = 1;
			while (i < code.length) {
				if (code[i] === "*" && code[i + 1] === "/") {
					mask[i++] = 1;
					mask[i++] = 1;
					break;
				}
				mask[i++] = 1;
			}
		} else if (c === "/" && isRegexStart(code, i)) {
			mask[i++] = 1;
			let inClass = false;
			while (i < code.length) {
				const rc = code[i];
				if (rc === "\\") {
					mask[i++] = 1;
					if (i < code.length) mask[i++] = 1;
					continue;
				}
				if (rc === "[") inClass = true;
				else if (rc === "]") inClass = false;
				else if (rc === "/" && !inClass) {
					mask[i++] = 1;
					break;
				} else if (rc === "\n") break;
				mask[i++] = 1;
			}
		} else if (c === '"' || c === "'" || c === "`") {
			const quote = c;
			mask[i++] = 1;
			while (i < code.length) {
				if (code[i] === "\\") {
					mask[i++] = 1;
					if (i < code.length) mask[i++] = 1;
					continue;
				}
				// 模板插值内部是代码，不遮罩
				if (quote === "`" && code[i] === "$" && code[i + 1] === "{") {
					mask[i++] = 1;
					mask[i++] = 1;
					let depth = 1;
					while (i < code.length && depth > 0) {
						if (code[i] === "{") depth++;
						else if (code[i] === "}") depth--;
						mask[i++] = depth === 0 ? 1 : 0;
					}
					continue;
				}
				if (code[i] === quote) {
					mask[i++] = 1;
					break;
				}
				mask[i++] = 1;
			}
		} else {
			i++;
		}
	}
	return mask;
}

/** 把字符串/注释/正则替换成等长空格，便于做正则匹配而不误伤。 */
export function maskCode(code) {
	const mask = buildCodeMask(code);
	let out = "";
	for (let i = 0; i < code.length; i++) out += mask[i] ? " " : code[i];
	return out;
}

/**
 * 只遮罩注释与正则字面量，**保留字符串内容**。
 *
 * 用于需要读字符串字面量的检查（如 `event.name === "dieAfter"`）——
 * maskCode 会把 "dieAfter" 抹掉，导致这类比较永远匹配不上（假阴性）。
 */
export function maskComments(code) {
	const mask = buildCodeMask(code);
	const commentMask = new Uint8Array(code.length);
	let i = 0;
	while (i < code.length) {
		const c = code[i];
		const n = code[i + 1];
		if (c === "/" && n === "/") {
			while (i < code.length && code[i] !== "\n") commentMask[i++] = 1;
		} else if (c === "/" && n === "*") {
			commentMask[i++] = 1;
			commentMask[i++] = 1;
			while (i < code.length) {
				if (code[i] === "*" && code[i + 1] === "/") {
					commentMask[i++] = 1;
					commentMask[i++] = 1;
					break;
				}
				commentMask[i++] = 1;
			}
		} else {
			i++;
		}
	}
	// 字符串内的内容保留（即使 mask 标记为 1），只有注释被遮罩
	let out = "";
	for (let j = 0; j < code.length; j++) out += commentMask[j] ? " " : code[j];
	void mask;
	return out;
}

/** 计算行号（1-based）。 */
export function lineOf(code, index) {
	let line = 1;
	for (let i = 0; i < index && i < code.length; i++) if (code[i] === "\n") line++;
	return line;
}

/** 扫描代码区的全角标点。 */
export function scanFullwidth(code, max = 10) {
	const mask = buildCodeMask(code);
	const found = [];
	for (let i = 0; i < code.length; i++) {
		if (mask[i]) continue;
		if (FULLWIDTH.test(code[i])) {
			found.push({ line: lineOf(code, i), column: i - code.lastIndexOf("\n", i - 1), char: code[i], index: i });
			if (found.length >= max) break;
		}
	}
	return found;
}

/**
 * 在遮罩后的代码里做正则匹配，返回带行号的结果。
 */
export function matchAll(code, regex) {
	const masked = maskCode(code);
	const out = [];
	const re = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
	let m;
	while ((m = re.exec(masked))) {
		out.push({ match: m[0], index: m.index, line: lineOf(code, m.index), groups: m.slice(1) });
		if (m[0].length === 0) re.lastIndex++;
	}
	return out;
}

/** 取某一行原文（用于报告）。 */
export function lineText(code, line) {
	const lines = code.split(/\r?\n/);
	return (lines[line - 1] || "").trim();
}
