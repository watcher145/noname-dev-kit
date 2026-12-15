/**
 * ES Module 缺引擎 import 检查（对应 P-extension-esm-import）。
 *
 * 扩展 ES module 里没有引擎注入（R24）：game/get/lib/ui/_status/ai 必须显式 import。
 * 判定：文件用了这些全局名（作为标识符调用/访问），但文件头没有对应 import。
 *
 * 只在文件看起来是 ES Module（有 export/import 语句）时检查。
 */
import { maskComments, lineOf, lineText } from "../code-mask.js";

const ENGINE_GLOBALS = ["lib", "game", "get", "ui", "_status", "ai"];

export function check(code, file = "unknown") {
	// ⚠️ 用 maskComments（保留字符串）：要匹配 import ... from "noname" 的路径字面量，
	//    maskCode 会把 "noname" 抹掉导致 import 语句识别不到（假阳性）。
	const masked = maskComments(code);
	const findings = [];
	// 必须是 ES Module
	if (!/^\s*(?:import|export)\b/m.test(masked)) return findings;

	// 收集已 import 的名字
	const imported = new Set();
	const importRe = /^\s*import\s*\{([^}]+)\}\s*from\s*["'][^"']+["']/gm;
	let im;
	while ((im = importRe.exec(masked))) {
		for (const part of im[1].split(",")) {
			const name = part.trim().split(/\s+as\s+/).pop().trim();
			if (name) imported.add(name);
		}
	}
	// 也认 import * as xxx
	const nsRe = /^\s*import\s+\*\s+as\s+(\w+)\s+from/gm;
	while ((im = nsRe.exec(masked))) imported.add(im[1]);

	// 排除本地声明遮蔽（const get = ... / function get(...)）
	const declared = new Set();
	const declRe = /(?:const|let|var|function|class)\s+(\w+)/g;
	while ((im = declRe.exec(masked))) declared.add(im[1]);

	for (const name of ENGINE_GLOBALS) {
		if (imported.has(name) || declared.has(name)) continue;
		// 是否真的被当作全局用：name. 或 name( 形式
		const used = new RegExp(`(?<![.\\w$])${name}\\s*[.(]`).test(masked);
		if (!used) continue;
		const hit = new RegExp(`(?<![.\\w$])${name}\\s*[.(]`).exec(masked);
		const line = lineOf(code, hit.index);
		findings.push({
			line,
			kind: "esm-missing-import",
			message: `用了引擎全局 \`${name}\` 但文件头没有 import —— 扩展 ES module 没有引擎注入（R24），运行时会 ReferenceError`,
			text: lineText(code, line),
			file,
		});
	}
	return findings;
}

export const meta = {
	id: "R-esm-import",
	title: "ES Module 缺引擎 import",
	severity: "error",
	docs: ["工程约定.md"],
};

export const probe = {
	bad: 'export const skills = { xxx: { content() { game.log(player, "x"); } } };',
	good: 'import { lib, game, get, ui, _status } from "noname";\nexport const skills = { xxx: { content() { game.log(player, "x"); } } };',
};
