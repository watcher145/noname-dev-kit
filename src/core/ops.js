/**
 * 统一操作层：MCP / DSH / CLI 三种适配器共用。
 *
 * 每个函数返回「可 JSON 序列化的纯数据」——适配器只负责传输与呈现，
 * 不含业务逻辑。这样三种接入的行为完全一致。
 */
import { join, resolve, isAbsolute } from "node:path";
import { existsSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { loadKnowledgeBase, getPitfall, getRule, KB_ROOT } from "./kb/load.js";
import { triage, search } from "./kb/triage.js";
import { verifyKnowledgeBase, buildEngineLock } from "./kb/verify.js";
import { buildDocs } from "./kbgen/build.js";
import { validateCode, validateFile, validateDir, verifyProbes, RULES } from "./validate/index.js";
import { checkLostIds, collectDefinedIds } from "./validate/rules/lost-id.js";
import { listBlocks, readBlock, writeBlocks, checkFidelity, writeFileWithBackup, readFileSafe } from "./blocks/index.js";

/** 解析游戏目录。 */
export function resolveGameDir(gameDir) {
	if (!gameDir) return null;
	const full = resolve(gameDir);
	if (!existsSync(join(full, "extension"))) return null;
	return full;
}

/** 列出游戏目录下的扩展包。 */
export function listExtensions(gameDir) {
	const root = resolveGameDir(gameDir);
	if (!root) return { ok: false, error: `不是有效的无名杀目录（缺 extension/）：${gameDir}`, extensions: [] };
	const dir = join(root, "extension");
	try {
		const extensions = readdirSync(dir)
			.filter((name) => {
				try {
					return statSync(join(dir, name)).isDirectory();
				} catch {
					return false;
				}
			})
			.sort();
		return { ok: true, extensions, gameDir: root };
	} catch (error) {
		return { ok: false, error: `读取 extension/ 失败：${error.message}`, extensions: [] };
	}
}

/**
 * 会话入口：返回路由表 + 引擎版本 + 概况。
 * 模型应该在任何无名杀任务开始时先调它。
 */
export function kbStart(options = {}) {
	const { gameDir, kbRoot = KB_ROOT } = options;
	const kb = loadKnowledgeBase(kbRoot);
	const root = resolveGameDir(gameDir);
	const ext = root ? listExtensions(root) : { extensions: [] };
	return {
		ok: kb.errors.length === 0,
		engine: {
			gameDir: root,
			valid: Boolean(root),
			engineVersion: kb.engineLock?.engineVersion || "未知（未生成 engine.lock.json）",
			lockFiles: kb.engineLock ? Object.keys(kb.engineLock.files || {}).length : 0,
		},
		knowledge: {
			pitfalls: kb.pitfalls.length,
			curated: kb.pitfalls.filter((p) => !p.migrated).length,
			migrated: kb.pitfalls.filter((p) => p.migrated).length,
			rules: kb.rules.length,
			validators: RULES.length,
			symptomRoutes: kb.symptoms.routes.length,
		},
		extensions: ext.extensions,
		/** 症状路由表全文 —— 即使模型不主动查，它也已经看到了 */
		symptomRoutes: (kb.symptoms.routes || []).map((r) => ({
			match: r.match,
			pitfalls: r.pitfalls,
			docs: r.docs,
			note: r.note,
		})),
		/** 铁律 */
		rules: [
			"先 noname_kb_start 拿路由表，不凭记忆写引擎 API",
			"报错先 noname_triage，不要自己猜根因",
			"改之前 noname_read_block 读当前真实代码，不凭对话记忆",
			"写只走 noname_write_block（通用 write/edit 会被守卫拦）",
			"每个改动后 noname_validate：FAIL 必须修，SKIP 不算通过",
			"新坑必须 noname_kb_add 且带 probe（正例+反例）",
			"交付报告五段式：根因(文件:行) → 改动 → 验证 → 进游戏怎么验 → 哪些没验",
		],
		errors: kb.errors,
		warnings: kb.warnings.slice(0, 20),
	};
}

/** 分诊。 */
export function kbTriage(text, options = {}) {
	return triage(text, { top: options.top ?? 5, kbRoot: options.kbRoot });
}

/** 检索。 */
export function kbSearch(query, options = {}) {
	return search(query, { top: options.top ?? 10, kbRoot: options.kbRoot });
}

/** 按 ID 取条目。 */
export function kbGet(id, options = {}) {
	const { kbRoot = KB_ROOT } = options;
	const pitfall = getPitfall(id, kbRoot);
	if (pitfall) return { ok: true, kind: "pitfall", entry: pitfall };
	const rule = getRule(id, kbRoot);
	if (rule) return { ok: true, kind: "rule", entry: rule };
	return { ok: false, error: `找不到条目「${id}」`, hint: "用 noname_kb_search 按关键词查" };
}

/** 新增坑（强制探针）。 */
export function kbAdd(entry, options = {}) {
	const { kbRoot = KB_ROOT, file = "custom.jsonl" } = options;
	const errors = [];
	if (!entry?.id || !/^P-[a-z0-9-]+$/.test(entry.id)) errors.push("id 必须形如 P-xxx（只含小写字母/数字/连字符）");
	for (const field of ["title", "cause", "fix"]) {
		if (!entry?.[field] || String(entry[field]).length < 8) errors.push(`${field} 必填且不少于 8 字符`);
	}
	if (!Array.isArray(entry?.symptoms) || !entry.symptoms.length) errors.push("symptoms 必填且至少 1 项（triage 靠它命中）");
	if (entry?.detector && !entry?.probe) errors.push("有 detector 必须有 probe（bad + good）");
	if (entry?.probe && (!entry.probe.bad || !entry.probe.good)) errors.push("probe 必须同时有 bad 与 good");
	if (errors.length) return { ok: false, errors };

	const dir = join(kbRoot, "pitfalls");
	mkdirSync(dir, { recursive: true });
	const target = join(dir, file);
	const existing = readFileSafe(target) || "";
	if (existing.includes(`"id":"${entry.id}"`)) return { ok: false, errors: [`ID「${entry.id}」已存在 —— ID 永不复用`] };
	writeFileSync(target, existing + (existing && !existing.endsWith("\n") ? "\n" : "") + JSON.stringify(entry) + "\n", "utf8");
	return { ok: true, written: target, id: entry.id };
}

/** 校验知识库与引擎一致性。 */
export function kbVerify(options = {}) {
	const { gameDir, kbRoot = KB_ROOT } = options;
	return verifyKnowledgeBase(gameDir, { kbRoot });
}

/** 生成 engine.lock.json。 */
export function kbLock(options = {}) {
	const { gameDir, kbRoot = KB_ROOT } = options;
	const root = resolveGameDir(gameDir);
	if (!root) return { ok: false, error: `不是有效的无名杀目录：${gameDir}` };
	const lock = buildEngineLock(root, kbRoot);
	const target = join(kbRoot, "engine.lock.json");
	writeFileSync(target, JSON.stringify(lock, null, 2) + "\n", "utf8");
	return { ok: true, written: target, fileCount: lock.fileCount, missingFiles: lock.missingFiles };
}

/** 生成文档。 */
export function kbBuild(options = {}) {
	const { kbRoot = KB_ROOT, outDir } = options;
	return buildDocs(kbRoot, outDir);
}

/** 探针自检。 */
export function kbProbes(options = {}) {
	const { kbRoot = KB_ROOT } = options;
	const kb = loadKnowledgeBase(kbRoot);
	return verifyProbes(kb);
}

/** 校验代码字符串。 */
export function validate(code, options = {}) {
	const result = validateCode(code, { file: options.file, only: options.only });
	const errors = result.findings.filter((f) => f.severity === "error");
	const warns = result.findings.filter((f) => f.severity !== "error");
	return {
		ok: errors.length === 0,
		errors,
		warnings: warns,
		summary: `${errors.length} 个错误，${warns.length} 个警告`,
	};
}

/** 校验文件。 */
export function validatePath(path, options = {}) {
	let st;
	try {
		st = statSync(path);
	} catch {
		return { ok: false, error: `路径不存在：${path}`, errors: [], warnings: [] };
	}
	const result = st.isDirectory() ? validateDir(path, options) : validateFile(path, options);
	const errors = result.findings.filter((f) => f.severity === "error");
	const warns = result.findings.filter((f) => f.severity !== "error");
	return {
		ok: errors.length === 0,
		errors,
		warnings: warns,
		fileCount: result.fileCount ?? 1,
		summary: `${errors.length} 个错误，${warns.length} 个警告`,
	};
}

/** 读区块。 */
export function blockRead(filePath, blockSpec) {
	const code = readFileSafe(filePath);
	if (code === null) return { ok: false, error: `文件不存在：${filePath}` };
	const [kind, id] = String(blockSpec || "").split(":");
	if (!kind || !id) {
		const blocks = listBlocks(code);
		return { ok: true, file: filePath, blocks };
	}
	const block = readBlock(code, kind, id);
	if (!block) return { ok: false, error: `区块 ${kind}:${id} 不存在（该文件可能尚未加锚点）`, blocks: listBlocks(code) };
	return { ok: true, file: filePath, block };
}

/**
 * 写区块（带备份 + 校验 + 保真 + 防丢 ID）。
 */
export function blockWrite(filePath, blocks, options = {}) {
	const { backupDir, declaredDeletes = [], skipValidate = false } = options;
	const oldCode = readFileSafe(filePath);
	const isNew = oldCode === null;
	const base = oldCode ?? "";
	const result = writeBlocks(base, blocks);
	if (result.errors.length) return { ok: false, errors: result.errors, wrote: false };

	// 校验
	if (!skipValidate) {
		const verdict = validateCode(result.code, { file: filePath });
		const errors = verdict.findings.filter((f) => f.severity === "error");
		if (errors.length) {
			return { ok: false, wrote: false, errors: errors.map((e) => `${e.file}:${e.line}: [${e.rule}] ${e.message}`), warnings: verdict.findings.filter((f) => f.severity !== "error") };
		}
	}

	// 保真（仅对已有文件）
	if (!isNew) {
		const scope = blocks.map((b) => ({ kind: b.kind, id: b.id }));
		const fidelity = checkFidelity(oldCode, result.code, scope);
		if (!fidelity.ok) {
			return {
				ok: false,
				wrote: false,
				errors: fidelity.changed.map((c) => `保真检查拒写：${c.kind}:${c.id} —— ${c.reason}`),
			};
		}
		// 防丢 ID
		const { lost } = checkLostIds(oldCode, result.code, declaredDeletes);
		if (lost.length) {
			return { ok: false, wrote: false, errors: [`检测到 ${lost.length} 个内部 ID 在新代码中消失：${lost.join(", ")} —— 若确要删除请在 declaredDeletes 声明`] };
		}
	}

	const writeResult = writeFileWithBackup(filePath, result.code, backupDir || join(filePath, "..", "backup"));
	if (!writeResult.ok) return { ok: false, wrote: false, errors: writeResult.errors };
	return { ok: true, wrote: true, written: result.written, file: filePath };
}

/** 骨架生成。 */
export function scaffold(kind, options = {}) {
	const { name, idPrefix = "xxx", style = "module" } = options;
	const safeName = name || "新扩展";
	const prefix = idPrefix.endsWith("_") ? idPrefix : `${idPrefix}_`;

	if (kind === "extension") {
		if (style === "classic") {
			return {
				ok: true,
				kind,
				files: {
					"extension.js": `game.import("extension", function (lib, game, ui, get, ai, _status) {
	return {
		name: "${safeName}",
		content: function (config, pack) {},
		precontent: function () {},
		arenaReady: function () {},
		help: {}, config: {},
		package: {
			character: { character: {}, translate: {} },
			card: { card: {}, translate: {}, list: [] },
			skill: { skill: {}, translate: {} },
			author: "", version: "1.0",
		},
	};
});
`,
				},
			};
		}
		return {
			ok: true,
			kind,
			files: {
				"extension.js": `import { lib, game, ui, get, ai, _status } from "../../noname.js";

export const type = "extension";

export default function () {
	return {
		name: "${safeName}",
		content(config, pack) {},
		precontent() {},
		arenaReady() {},
		config: {},
		help: {},
		package: {
			character: { character: {}, translate: {} },
			card: { card: {}, translate: {}, list: [] },
			skill: { skill: {}, translate: {} },
			author: "",
			version: "1.0",
		},
		editable: false,
		connect: false,
	};
}
`,
				"src/skill/skill.js": `import { lib, game, ui, get, _status } from "noname";

export const skills = {
	//#noname-kit-begin skill:${prefix}example
	${prefix}example: {
		trigger: { player: "phaseBegin" },
		async content(event, trigger, player) {},
	},
	//#noname-kit-end skill:${prefix}example
};

export const skillTranslate = {
	"${prefix}example": "示例",
	"${prefix}example_info": "描述……",
};
`,
				"src/character/character.js": `export const characters = {
	//#noname-kit-begin character:${prefix}hero
	${prefix}hero: { sex: "male", group: "qun", hp: 4, skills: ["${prefix}example"] },
	//#noname-kit-end character:${prefix}hero
};

export const characterTranslate = {
	"${prefix}hero": "示例武将",
};
`,
				"src/package.js": `export const packages = {
	character: {
		character: {
			//#noname-kit-begin translate:${prefix}hero
			//#noname-kit-end translate:${prefix}hero
		},
		translate: {},
	},
	skill: {
		skill: {},
		translate: {},
	},
};
`,
			},
		};
	}

	if (kind === "skill") {
		return {
			ok: true,
			kind,
			files: {
				[`${prefix}${options.id || "newskill"}`]: `//#noname-kit-begin skill:${prefix}${options.id || "newskill"}
	${prefix}${options.id || "newskill"}: {
		trigger: { player: "phaseBegin" },
		filter(event, player) { return true; },
		async content(event, trigger, player) {},
	},
	//#noname-kit-end skill:${prefix}${options.id || "newskill"}`,
			},
			translate: {
				[`${prefix}${options.id || "newskill"}`]: options.title || "新技能",
				[`${prefix}${options.id || "newskill"}_info`]: options.desc || "描述……",
			},
		};
	}

	if (kind === "mode") {
		return {
			ok: true,
			kind,
			files: {
				"mode.js": `import { lib, game, ui, get, ai, _status } from "noname";

export default function () {
	return {
		name: "${safeName}",
		start: function () {
			// 选将 → 开局
		},
		game: {
			start: function () {},
			getRoomInfo: function () { return {}; },
		},
		element: { player: {} },
	};
}
`,
			},
			checklist: ["选将", "开局", "回合循环", "结算", "再次开局", "联机结算"],
		};
	}

	if (kind === "mechanic") {
		return {
			ok: true,
			kind,
			files: {
				"mechanic.js": `// 自定义机制：技能型 / 共用规则 / 全局规则 三类
// 约定：包内 nnkMechanic_<id> 对象 + 三类公开方法
export const mechanics = {
	//#noname-kit-begin mechanic:${prefix}example
	"nnkMechanic_${prefix}example": {
		kind: "skill-type",
		name: "示例机制",
		// 判定：能否使用
		canUse(player) { return true; },
		// 结算：实际效果
		async resolve(player, event) {},
		// 说明：规则文本
		describe() { return "规则说明……"; },
	},
	//#noname-kit-end mechanic:${prefix}example
};
`,
			},
			checklist: ["接入点", "启停时机", "适用范围", "重复来源", "联机结算"],
		};
	}

	return { ok: false, error: `未知骨架类型「${kind}」，允许：extension / skill / mode / mechanic` };
}
