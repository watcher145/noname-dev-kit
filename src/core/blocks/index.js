/**
 * 锚点区块读写（借鉴 dsh-noname-kit 的区块化设计）。
 *
 * 格式（纯注释行，引擎忽略，对现有代码零行为影响）：
 *   //#noname-kit-begin skill:threed_fenyie
 *     threed_fenyie: { ... },
 *   //#noname-kit-end skill:threed_fenyie
 *
 * 为什么要锚点：`threed.js` 2.3 万行 / 1600+ 技能。
 * 靠行号 + 字符串匹配改一个技能，行号漂移就失败，且读整个文件耗 context。
 * 锚点让「定位」变成确定性的，「只读一个区块」变成可能。
 *
 * 迁移策略：**按需加锚**，不主动全量迁移存量文件。
 * 无锚的存量文件支持「虚拟区块」（只读，不写）。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { parse } from "acorn";

const BEGIN_RE = /^[ \t]*\/\/#noname-kit-begin\s+([\w]+):([\w\u4e00-\u9fff-]+)[ \t\r]*$/;
const END_RE = /^[ \t]*\/\/#noname-kit-end\s+([\w]+):([\w\u4e00-\u9fff-]+)[ \t\r]*$/;
const ANCHOR_LINE_RE = /^[ \t]*\/\/#noname-kit-(begin|end)\s+/;

export const KINDS = ["skill", "character", "card", "translate", "mode", "mechanic"];

function parseAst(code) {
	for (const sourceType of ["module", "script"]) {
		try {
			return parse(code, { ecmaVersion: "latest", sourceType, locations: true });
		} catch {}
	}
	return null;
}

/** 找到文件里主导出/顶层对象字面量（如 export default { ... } 或 export const xxx = { ... }）。 */
function findContainerObject(ast) {
	if (!ast?.body?.length) return null;
	const candidates = [];
	const namedVars = new Map();

	for (const stmt of ast.body) {
		if (stmt.type === "VariableDeclaration") {
			for (const decl of stmt.declarations) {
				if (decl.id?.type === "Identifier" && decl.init?.type === "ObjectExpression") {
					namedVars.set(decl.id.name, decl.init);
					candidates.push({ node: decl.init, priority: 2 });
				}
			}
		} else if (stmt.type === "ExportNamedDeclaration" && stmt.declaration?.type === "VariableDeclaration") {
			for (const decl of stmt.declaration.declarations) {
				if (decl.id?.type === "Identifier" && decl.init?.type === "ObjectExpression") {
					namedVars.set(decl.id.name, decl.init);
					candidates.push({ node: decl.init, priority: 4 });
				}
			}
		} else if (stmt.type === "ExportDefaultDeclaration") {
			if (stmt.declaration?.type === "ObjectExpression") {
				candidates.push({ node: stmt.declaration, priority: 5 });
			} else if (stmt.declaration?.type === "Identifier" && namedVars.has(stmt.declaration.name)) {
				candidates.push({ node: namedVars.get(stmt.declaration.name), priority: 5 });
			}
		} else if (stmt.type === "ExpressionStatement" && stmt.expression?.type === "AssignmentExpression") {
			const right = stmt.expression.right;
			if (right?.type === "ObjectExpression") {
				candidates.push({ node: right, priority: 3 });
			}
		}
	}
	if (!candidates.length) return null;
	candidates.sort((a, b) => (b.priority - a.priority) || (b.node.properties.length - a.node.properties.length));
	return candidates[0].node;
}

/** 在对象字面量（或顶层容器）中按属性名查找未加锚的存量属性行范围。 */
function findAstPropertySpan(code, id) {
	const ast = parseAst(code);
	if (!ast) return null;
	const container = findContainerObject(ast);
	if (!container) return null;
	for (const prop of container.properties) {
		if (prop.type !== "Property") continue;
		const keyName = prop.key?.type === "Identifier" ? prop.key.name : prop.key?.type === "Literal" ? String(prop.key.value) : null;
		if (keyName === id) {
			return {
				startLine: prop.loc.start.line,
				endLine: prop.loc.end.line,
				container,
			};
		}
	}
	return { startLine: null, endLine: null, container };
}

/**
 * 列出文件里的锚点区块。
 * @returns {Array<{kind:string, id:string, startLine:number, endLine:number, innerStart:number, innerEnd:number}>}
 */
export function listBlocks(code) {
	const lines = code.split(/\r?\n/);
	const blocks = [];
	let open = null;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const begin = BEGIN_RE.exec(line);
		if (begin) {
			if (open) {
				// 嵌套/未闭合：报告但不崩
				blocks.push({ ...open, broken: `第 ${i + 1} 行出现新的 begin，${open.kind}:${open.id} 未闭合` });
			}
			open = { kind: begin[1], id: begin[2], startLine: i + 1, innerStart: i + 2 };
			continue;
		}
		const end = END_RE.exec(line);
		if (end && open) {
			if (end[1] !== open.kind || end[2] !== open.id) {
				blocks.push({ ...open, endLine: i + 1, innerEnd: i, broken: `end 标签不匹配：期望 ${open.kind}:${open.id}，实际 ${end[1]}:${end[2]}` });
			} else {
				blocks.push({ ...open, endLine: i + 1, innerEnd: i });
			}
			open = null;
		}
	}
	if (open) blocks.push({ ...open, broken: "文件末尾未闭合" });
	return blocks;
}

/** 读一个区块的内容（不含锚点行；无锚点时用 AST 虚拟只读）。 */
export function readBlock(code, kind, id) {
	const lines = code.split(/\r?\n/);
	const block = listBlocks(code).find((b) => b.kind === kind && b.id === id && !b.broken);
	if (block) {
		return {
			kind,
			id,
			startLine: block.startLine,
			endLine: block.endLine,
			code: lines.slice(block.innerStart - 1, block.innerEnd).join("\n"),
		};
	}
	const astHit = findAstPropertySpan(code, id);
	if (astHit?.startLine != null) {
		return {
			kind,
			id,
			startLine: astHit.startLine,
			endLine: astHit.endLine,
			code: lines.slice(astHit.startLine - 1, astHit.endLine).join("\n"),
			virtual: true,
		};
	}
	return null;
}

/**
 * 写入/替换区块。
 *   · 区块已存在 → 替换内文
 *   · 无锚点但 AST 找到同名属性 → 自动加锚并替换（按需加锚）
 *   · 全新条目且存在导出对象字面量容器 → 插在最后一个属性之后、闭括号之前
 *   · 否则 → 在文件末尾追加（带锚点）
 *
 * @param {string} code 原文件内容
 * @param {Array<{kind:string, id:string, code:string}>} blocks
 * @returns {{code:string, written:Array<{kind:string,id:string,action:string}>, errors:string[]}}
 */
export function writeBlocks(code, blocks) {
	let lines = code.split(/\r?\n/);
	const written = [];
	const errors = [];

	for (const item of blocks) {
		if (!KINDS.includes(item.kind)) {
			errors.push(`未知区块类型「${item.kind}」，允许：${KINDS.join("/")}`);
			continue;
		}
		if (!item.id || !/^[\w\u4e00-\u9fff-]+$/.test(item.id)) {
			errors.push(`非法区块 ID「${item.id}」`);
			continue;
		}
		const inner = String(item.code ?? "").replace(/\r?\n$/, "");
		const innerLines = inner.split(/\r?\n/);
		const curCode = lines.join("\n");
		const existing = listBlocks(curCode).find((b) => b.kind === item.kind && b.id === item.id && !b.broken);

		if (existing) {
			// 替换内文（保留锚点行与原有缩进风格）
			const before = lines.slice(0, existing.innerStart - 1);
			const after = lines.slice(existing.innerEnd);
			lines = [...before, ...innerLines, ...after];
			written.push({ kind: item.kind, id: item.id, action: "replaced" });
			continue;
		}

		const astHit = findAstPropertySpan(curCode, item.id);
		if (astHit?.startLine != null) {
			// 存量无锚点属性：按需加锚并替换
			const before = lines.slice(0, astHit.startLine - 1);
			const after = lines.slice(astHit.endLine);
			const endTrim = innerLines[innerLines.length - 1]?.trimEnd() || "";
			const origEndTrim = lines[astHit.endLine - 1]?.trimEnd() || "";
			if (origEndTrim.endsWith(",") && !endTrim.endsWith(",")) {
				innerLines[innerLines.length - 1] = innerLines[innerLines.length - 1] + ",";
			}
			lines = [
				...before,
				`//#noname-kit-begin ${item.kind}:${item.id}`,
				...innerLines,
				`//#noname-kit-end ${item.kind}:${item.id}`,
				...after,
			];
			written.push({ kind: item.kind, id: item.id, action: "anchored_replaced" });
		} else if (astHit?.container) {
			// 全新条目插入导出对象字面量内部末尾
			const props = astHit.container.properties;
			const endTrim = innerLines[innerLines.length - 1]?.trimEnd() || "";
			if (!endTrim.endsWith(",")) {
				innerLines[innerLines.length - 1] = innerLines[innerLines.length - 1] + ",";
			}
			if (props.length > 0) {
				const lastProp = props[props.length - 1];
				let insertAfterLine = lastProp.loc.end.line;
				const lastLineText = lines[insertAfterLine - 1];
				// 确保前一个属性末尾有逗号（保留行尾注释如的话则插在前面）
				if (!/,\s*(?:\/\/.*)?$/.test(lastLineText)) {
					lines[insertAfterLine - 1] = lastLineText.replace(/(\s*(?:\/\/.*)?)$/, ",$1");
				}
				// 若最后一个属性本身带 //#noname-kit-end 锚点，新区块必须插在其 end 锚点之后，避免嵌套破坏原锚点
				while (insertAfterLine < lines.length && /^\s*\/\/#noname-kit-end\s+/.test(lines[insertAfterLine])) {
					insertAfterLine++;
				}
				const before = lines.slice(0, insertAfterLine);
				const after = lines.slice(insertAfterLine);
				lines = [
					...before,
					`//#noname-kit-begin ${item.kind}:${item.id}`,
					...innerLines,
					`//#noname-kit-end ${item.kind}:${item.id}`,
					...after,
				];
			} else {
				const closeLine = astHit.container.loc.end.line;
				const before = lines.slice(0, closeLine - 1);
				const after = lines.slice(closeLine - 1);
				lines = [
					...before,
					`//#noname-kit-begin ${item.kind}:${item.id}`,
					...innerLines,
					`//#noname-kit-end ${item.kind}:${item.id}`,
					...after,
				];
			}
			written.push({ kind: item.kind, id: item.id, action: "inserted_in_object" });
		} else {
			// 非对象字面量文件：追加到文件末尾
			if (lines.length && lines[lines.length - 1].trim() !== "") lines.push("");
			lines.push(`//#noname-kit-begin ${item.kind}:${item.id}`);
			lines.push(...innerLines);
			lines.push(`//#noname-kit-end ${item.kind}:${item.id}`);
			written.push({ kind: item.kind, id: item.id, action: "appended" });
		}
	}

	return { code: lines.join("\n"), written, errors };
}

/**
 * 保真检查：未授权区域是否被改动。
 *
 * 做法：把授权区块的内文挖空，再比对剩余文本。
 * 任何差异都说明写入了范围外的内容。
 *
 * @returns {{ok:boolean, changed:Array<{kind:string,id:string,reason:string}>}}
 */
export function checkFidelity(oldCode, newCode, scope = []) {
	const authorized = new Set(scope.map((s) => `${s.kind}:${s.id}`));
	const oldAnchors = new Set(listBlocks(oldCode).filter((x) => !x.broken).map((x) => `${x.kind}:${x.id}`));

	const stripNew = (code) => {
		const lines = code.split(/\r?\n/);
		const blocks = listBlocks(code).filter((b) => !b.broken);
		const out = [];
		let cursor = 0;
		for (const b of blocks) {
			const key = `${b.kind}:${b.id}`;
			const isAuth = authorized.has(key);
			out.push(...lines.slice(cursor, b.startLine - 1));
			if (isAuth) {
				if (oldAnchors.has(key)) {
					out.push(lines[b.startLine - 1], `/* authorized:${key} */`, lines[b.endLine - 1]);
				} else {
					const astInOld = findAstPropertySpan(oldCode, b.id);
					if (astInOld?.startLine != null) out.push(`/* authorized:${key} */`);
					// 全新插入的区块：从两侧剔除，只核对区块外原文（允许前一行补末尾逗号）
				}
			} else {
				out.push(...lines.slice(b.startLine - 1, b.endLine));
			}
			cursor = b.endLine;
		}
		out.push(...lines.slice(cursor));
		return out.join("\n");
	};

	const stripOld = (code) => {
		let lines = code.split(/\r?\n/);
		// 先替换已有锚点
		const blocks = listBlocks(code).filter((b) => !b.broken);
		const out = [];
		let cursor = 0;
		for (const b of blocks) {
			const key = `${b.kind}:${b.id}`;
			out.push(...lines.slice(cursor, b.startLine - 1));
			if (authorized.has(key)) {
				out.push(lines[b.startLine - 1], `/* authorized:${key} */`, lines[b.endLine - 1]);
			} else {
				out.push(...lines.slice(b.startLine - 1, b.endLine));
			}
			cursor = b.endLine;
		}
		out.push(...lines.slice(cursor));
		// 再把本次「首次按需加锚」的存量属性也挖空
		let merged = out.join("\n");
		for (const s of scope) {
			const key = `${s.kind}:${s.id}`;
			if (oldAnchors.has(key)) continue;
			const astHit = findAstPropertySpan(merged, s.id);
			if (astHit?.startLine != null) {
				const ml = merged.split(/\r?\n/);
				merged = [...ml.slice(0, astHit.startLine - 1), `/* authorized:${key} */`, ...ml.slice(astHit.endLine)].join("\n");
			}
		}
		return merged;
	};

	const a = stripOld(oldCode);
	const b = stripNew(newCode);
	if (a === b) return { ok: true, changed: [] };
	// 容许全新插入时仅在前一个属性末尾补了一个逗号
	const normComma = (s) => s.replace(/,(\s*(?:\/\/.*)?)$/gm, "$1");
	if (normComma(a) === normComma(b)) return { ok: true, changed: [] };

	// 找出哪些未授权区块变了
	const changed = [];
	const oldBlocks = new Map(listBlocks(oldCode).filter((x) => !x.broken).map((x) => [`${x.kind}:${x.id}`, x]));
	const newBlocks = new Map(listBlocks(newCode).filter((x) => !x.broken).map((x) => [`${x.kind}:${x.id}`, x]));
	const oldLines = oldCode.split(/\r?\n/);
	const newLines = newCode.split(/\r?\n/);
	for (const [key, ob] of oldBlocks) {
		if (authorized.has(key)) continue;
		const nb = newBlocks.get(key);
		if (!nb) {
			changed.push({ kind: ob.kind, id: ob.id, reason: "未授权区块在新代码中消失" });
			continue;
		}
		const oc = oldLines.slice(ob.innerStart - 1, ob.innerEnd).join("\n");
		const nc = newLines.slice(nb.innerStart - 1, nb.innerEnd).join("\n");
		if (oc !== nc) changed.push({ kind: ob.kind, id: ob.id, reason: "未授权区块内容被改动" });
	}
	// 范围外新增的区块
	for (const [key, nb] of newBlocks) {
		if (authorized.has(key) || oldBlocks.has(key)) continue;
		changed.push({ kind: nb.kind, id: nb.id, reason: "范围外新增了区块" });
	}
	if (!changed.length) changed.push({ kind: "?", id: "?", reason: "锚点之外的原文被改动" });
	return { ok: false, changed };
}

/** 剥掉所有锚点注释行（用于 diff 比较时忽略锚点噪声）。 */
export function stripAnchors(code) {
	return code
		.split(/\r?\n/)
		.filter((line) => !ANCHOR_LINE_RE.test(line))
		.join("\n");
}

/** 写文件并自动备份。 */
export function writeFileWithBackup(filePath, code, backupDir) {
	const errors = [];
	if (existsSync(filePath)) {
		try {
			mkdirSync(backupDir, { recursive: true });
			const stamp = new Date().toISOString().replace(/[:.]/g, "-");
			copyFileSync(filePath, join(backupDir, `${filePath.split(/[\\/]/).pop()}.${stamp}.bak`));
		} catch (error) {
			errors.push(`备份失败：${error.message}`);
			return { ok: false, errors };
		}
	}
	try {
		mkdirSync(dirname(filePath), { recursive: true });
		writeFileSync(filePath, code, "utf8");
	} catch (error) {
		errors.push(`写入失败：${error.message}`);
		return { ok: false, errors };
	}
	return { ok: true, errors };
}

/** 读文件（不存在返回 null）。 */
export function readFileSafe(filePath) {
	if (!existsSync(filePath)) return null;
	try {
		return readFileSync(filePath, "utf8");
	} catch {
		return null;
	}
}
