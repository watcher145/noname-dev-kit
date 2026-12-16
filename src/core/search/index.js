/**
 * 多源模糊参考检索（L0-A 原生 + card/ + L0-B 扩展模糊检索与质量评分）：
 *   1. 原生技能（character/）
 *   2. 扩展技能（extension/* /src/skill/ 等 + translate/）— 附带 A/B/C 可移植性评级与外部依赖检测
 *   3. 原生卡牌（card/）
 *
 * 特性：
 *   - 精确 ID 查找（--id 或纯英文 ID）
 *   - 牌名隔离匹配：提取【牌名】或已知牌名精确加分，禁止跨锦囊/基本牌互相扩展
 *   - 同义概念簇 + BM25（CJK 2-gram + 驼峰/下划线拆分代码词）
 *   - 扩展代码 A/B/C 质量与可移植性打分 + 风险标记 + 外部依赖提取
 *   - 持久化磁盘索引缓存（~/.noname-dev-kit/cache/，按文件 mtime+size 校验，按需读源码片段）
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { grams } from "../kb/triage.js";

const INDEX_CACHE = new Map();
const CACHE_VERSION = 2;

/**
 * 同义概念簇：把口语/描述措辞与原生技能措辞、引擎字段打通。
 * 注意：绝不把具体牌名混在同一个簇里做跨牌名扩展。
 */
const SYNONYM_GROUPS = [
	{
		name: "extra_effect",
		terms: ["额外结算", "相同结算", "多结算", "结算两次", "额外执行", "effectCount"],
		weight: 10,
	},
	{
		name: "direct_hit",
		terms: ["不可响应", "不能被响应", "不能响应", "无法响应", "不能使用闪", "不能被无懈", "directHit"],
		weight: 7,
	},
	{
		name: "shown_cards",
		terms: ["明置", "暗置", "展示手牌", "亮出", "addShownCards", "visible_"],
		weight: 6,
	},
	{
		name: "expansion",
		terms: ["置于武将牌上", "置于其武将牌上", "移出游戏", "addToExpansion"],
		weight: 6,
	},
	{
		name: "pile_bottom",
		terms: ["牌堆底", "置于牌堆底", "bottomCards", "cardsGotoPile", "getBottomCards"],
		weight: 7,
	},
	{
		name: "view_as",
		terms: ["视为使用", "视为打出", "当做", "当作", "当【", "viewAs", "chooseButton", "hiddenCard"],
		weight: 6,
	},
	{
		name: "adjust_hand",
		terms: ["调整手牌", "手牌调整至", "摸至", "弃置至", "drawTo", "adjustHand"],
		weight: 6,
	},
	{
		name: "pindian",
		terms: ["拼点", "chooseToCompare", "fixedResult"],
		weight: 7,
	},
	{
		name: "judge",
		terms: ["判定", "改判", "判定牌", "directresult", "judging", "judge"],
		weight: 6,
	},
	{
		name: "damage",
		terms: ["受到伤害", "造成伤害", "体力值", "失去体力", "回复", "damageEnd", "damageBegin"],
		weight: 5,
	},
	{
		name: "phase",
		terms: ["准备阶段", "判定阶段", "摸牌阶段", "出牌阶段", "弃牌阶段", "结束阶段", "回合开始", "回合结束", "额外回合", "phaseZhunbei"],
		weight: 4,
	},
	{
		name: "move",
		terms: ["弃置", "摸一张牌", "摸两张牌", "获得", "交给", "额外交给", "重铸", "交换手牌", "swapHandcards"],
		weight: 5,
	},
	{
		name: "limit",
		terms: ["每回合限一次", "每轮限一次", "出牌阶段限一次", "限定技", "觉醒技", "锁定技", "转换技", "使命技", "usable"],
		weight: 4,
	},
	{
		name: "state",
		terms: ["翻面", "横置", "铁索", "标记", "失效", "手牌上限", "maxHandcard"],
		weight: 4,
	},
	{
		name: "card_authoring",
		terms: ["fullimage", "cardPrompt", "destroy", "discardPile", "selfDestroyed", "延时锦囊", "自定义牌"],
		weight: 7,
	},
];

/**
 * 已知多字牌名（单字基本牌需配合【】提取，避免误命中普通汉字）。
 */
const KNOWN_CARD_NAMES = [
	"推心置腹",
	"兵临城下",
	"树上开花",
	"五谷丰登",
	"顺手牵羊",
	"过河拆桥",
	"乐不思蜀",
	"兵粮寸断",
	"南蛮入侵",
	"万箭齐发",
	"桃园结义",
	"无懈可击",
	"铁索连环",
	"无中生有",
	"借刀杀人",
	"远交近攻",
	"知己知彼",
	"以逸待劳",
	"草船借箭",
	"水淹七军",
	"逐近弃远",
	"出其不意",
	"洞烛先机",
	"趁火打劫",
	"声东击西",
	"增兵减灶",
	"调虎离山",
	"火烧连营",
	"浮雷",
	"火攻",
	"决斗",
	"闪电",
	"八卦阵",
	"仁王盾",
	"藤甲",
	"白银狮子",
	"诸葛连弩",
	"青龙偃月刀",
	"丈八蛇矛",
	"贯石斧",
	"青釭剑",
	"寒冰剑",
	"麒麟弓",
	"方天画戟",
	"雌雄双股剑",
	"朱雀羽扇",
	"古锭刀",
	"木牛流马",
];

const CARD_ID_ALIAS = new Map([
	["tuixinzhifu", "推心置腹"],
	["binglinchengxia", "兵临城下"],
	["shushangkaihua", "树上开花"],
	["huogong", "火攻"],
	["wugufengdeng", "五谷丰登"],
	["shunshou", "顺手牵羊"],
	["guohe", "过河拆桥"],
	["lebu", "乐不思蜀"],
	["bingliang", "兵粮寸断"],
	["juedou", "决斗"],
	["wuxie", "无懈可击"],
	["tiesuo", "铁索连环"],
	["wuzhong", "无中生有"],
	["jiedao", "借刀杀人"],
	["nanman", "南蛮入侵"],
	["wanjian", "万箭齐发"],
	["taoyuan", "桃园结义"],
]);

function extractCardNames(text) {
	const out = new Set();
	if (!text) return out;
	const bracketRe = /【([^】]{1,12})】/g;
	let m;
	while ((m = bracketRe.exec(text))) {
		out.add(m[1].trim());
	}
	for (const cn of KNOWN_CARD_NAMES) {
		if (text.includes(cn)) out.add(cn);
	}
	const lower = text.toLowerCase();
	for (const [id, cn] of CARD_ID_ALIAS) {
		if (lower.includes(id)) out.add(cn);
	}
	return out;
}

/**
 * 词元化：中文 2-gram + 连续中文词块 + 英文/数字 identifier 拆分（camelCase / snake_case）。
 */
function tokenize(text) {
	const tokens = new Set();
	if (!text) return tokens;
	const str = String(text);

	for (const g of grams(str)) {
		tokens.add(g);
	}

	const asciiRe = /[a-zA-Z_][a-zA-Z0-9_]{1,40}/g;
	let m;
	while ((m = asciiRe.exec(str))) {
		const raw = m[0];
		const low = raw.toLowerCase();
		tokens.add(low);
		const parts = raw
			.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
			.toLowerCase()
			.split("_")
			.filter((p) => p.length >= 2);
		for (const p of parts) tokens.add(p);
	}

	return tokens;
}

/**
 * 评估扩展技能代码质量与可移植性（A/B/C）。
 */
export function scoreExtensionQuality(code) {
	const src = String(code || "");
	const flags = [];
	const externalDeps = new Set();
	let pts = 60;
	let critical = 0;

	if (/lib\.element\.(?:player|card|event)\s*\.|\.prototype\.\w+\s*=/.test(src)) {
		flags.push("prototype_override");
		pts -= 35;
		critical++;
	}

	// 检查 filter 块内是否有明显状态修改
	const filterMatch = src.match(/filter\s*(?:\([^)]*\)|:\s*(?:async\s+)?function\s*\([^)]*\))\s*\{[\s\S]{0,450}/);
	if (
		filterMatch &&
		/(?:\.(?:gain|discard|draw|damage|loseHp|recover|addSkill|removeSkill|markSkill|unmarkSkill)\s*\(|\.storage(?:\.\w+|\[[^\]]+\])\s*(?:[+\-*]?=(?!=)|\+\+|--)|game\.log\s*\()/.test(
			filterMatch[0],
		)
	) {
		flags.push("filter_side_effect");
		pts -= 25;
		critical++;
	}

	if (/\b(?:window|document)\.(?:addEventListener|getElementById|querySelector|on\w+)\b|\bsetInterval\s*\(/.test(src)) {
		flags.push("window_global");
		pts -= 20;
		critical++;
	}

	if (/["']step\s+\d+["']/.test(src)) {
		flags.push("legacy_step_string");
		pts -= 15;
	}

	if (/<font\b/i.test(src)) {
		flags.push("deprecated_font_tag");
		pts -= 8;
	}

	// 外部依赖探测
	const depPatterns = [
		/\blib\.config\.extension_[a-zA-Z0-9_]+/g,
		/\b(?:ext|qx)[A-Z_][a-zA-Z0-9_]*/g,
		/\bextFunction\b/g,
		/\blib\.[a-z]+_[a-zA-Z0-9_]+/g,
	];
	for (const re of depPatterns) {
		let dm;
		while ((dm = re.exec(src))) {
			externalDeps.add(dm[0]);
		}
	}
	if (externalDeps.size > 0) {
		flags.push("external_dep");
		pts -= Math.min(15, externalDeps.size * 5);
	}

	// 正向指标
	if (/\basync\s+content\s*\(|\bcontent\s*:\s*async\b/.test(src)) pts += 15;
	if (/\.forResult\s*\(/.test(src)) pts += 10;
	if (/\bonremove\s*[:(]/.test(src)) pts += 10;
	if (/\bai\s*:\s*\{/.test(src)) pts += 10;

	let grade = "B";
	if (critical > 0 || pts < 45) grade = "C";
	else if (pts >= 70 && flags.length === 0) grade = "A";

	return {
		grade,
		score: Math.max(0, Math.min(100, pts)),
		flags,
		externalDeps: [...externalDeps],
	};
}

function walkJs(dir, out = []) {
	if (!existsSync(dir)) return out;
	for (const name of readdirSync(dir)) {
		if (name === "node_modules" || name === "backup" || name === ".git" || name === ".ai-fix-backup") continue;
		const full = join(dir, name);
		let st;
		try {
			st = statSync(full);
		} catch {
			continue;
		}
		if (st.isDirectory()) walkJs(full, out);
		else if (name.endsWith(".js")) out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
	}
	return out;
}

function extractExtName(relPath) {
	const parts = relPath.split("/");
	const idx = parts.indexOf("extension");
	return idx >= 0 && parts[idx + 1] ? parts[idx + 1] : null;
}

function extractBodyLines(lines, startLine, maxLines = 110) {
	const end = Math.min(lines.length, startLine - 1 + maxLines);
	let depth = 0;
	let started = false;
	const collected = [];
	for (let i = startLine - 1; i < end; i++) {
		const ln = lines[i];
		collected.push(ln);
		for (let j = 0; j < ln.length; j++) {
			const ch = ln[j];
			if (ch === "{") {
				depth++;
				started = true;
			} else if (ch === "}") {
				depth--;
				if (started && depth <= 0) return collected.join("\n");
			}
		}
	}
	return collected.join("\n");
}

function collectFromFiles(root, fileInfos, sourceKind) {
	const translates = new Map();
	const infos = new Map();
	const defs = new Map();

	const infoRe = /^[ \t]*["']?([a-zA-Z0-9_]+)_info["']?\s*:\s*(?:(["'`])((?:\\.|(?!\2).)*)\2|[\r\n]+\s*(["'`])((?:\\.|(?!\4).)*)\4)/gm;
	const nameRe = /^[ \t]*["']?([a-zA-Z0-9_]+)["']?\s*:\s*(["'])((?:\\.|(?!\2).)*)\2\s*,?[ \t]*$/gm;
	const defRe = /^[ \t]*([a-zA-Z0-9_]+)\s*:\s*\{[ \t]*$/gm;

	for (const f of fileInfos) {
		let text;
		try {
			text = readFileSync(f.path, "utf8");
		} catch {
			continue;
		}
		const rel = relative(root, f.path).replace(/\\/g, "/");
		let m;
		while ((m = infoRe.exec(text))) {
			const id = m[1];
			const val = m[3] ?? m[5] ?? "";
			if (val && !infos.has(id)) infos.set(id, val);
		}
		while ((m = nameRe.exec(text))) {
			const id = m[1];
			if (!id.endsWith("_info") && !translates.has(id)) translates.set(id, m[3]);
		}
		const lines = text.split(/\r?\n/);
		let prevIdx = 0;
		let prevLine = 1;
		while ((m = defRe.exec(text))) {
			const id = m[1];
			if (["subSkill", "ai", "mod", "trigger", "intro", "chooseButton", "effect", "tag", "basic", "result", "translate"].includes(id)) continue;
			if (defs.has(id)) continue;
			for (let k = prevIdx; k < m.index; k++) {
				if (text.charCodeAt(k) === 10) prevLine++;
			}
			prevIdx = m.index;
			const startLine = prevLine;
			const body = extractBodyLines(lines, startLine, 100);
			const ok =
				sourceKind === "card"
					? /(?:type|subtype|enable|filterTarget|content|selectTarget|fullimage|cardPrompt)\s*[:(]/.test(body)
					: /(?:trigger|enable|mod|viewAs|content|filter|ai)\s*[:(]/.test(body);
			if (!ok) continue;
			defs.set(id, { file: rel, line: startLine, body });
		}
	}

	const entries = [];
	for (const [id, def] of defs) {
		const info = infos.get(id) || "";
		const name = translates.get(id) || "";
		if (!info && !name) continue;

		const displayTitle = name || id;
		const corpus = `${displayTitle} ${info} ${def.body}`;
		const concepts = [];
		for (const cg of SYNONYM_GROUPS) {
			if (cg.terms.some((t) => corpus.includes(t))) concepts.push(cg.name);
		}
		const cardNames = [...extractCardNames(`${displayTitle} ${info}`)];
		const tokenSet = tokenize(`${displayTitle} ${info} ${def.body.slice(0, 1200)}`);
		const quality = sourceKind === "extension" ? scoreExtensionQuality(def.body) : null;

		entries.push({
			id,
			source: sourceKind,
			extName: sourceKind === "extension" ? extractExtName(def.file) : null,
			name: displayTitle,
			info,
			file: def.file,
			line: def.line,
			concepts,
			cardNames,
			tokens: [...tokenSet],
			quality,
		});
	}
	return entries;
}

function getCacheFilePath(root) {
	const sha = createHash("sha1").update(root).digest("hex").slice(0, 16);
	return join(homedir(), ".noname-dev-kit", "cache", `search-${sha}.json`);
}

function isCacheValid(cached, allFiles) {
	if (!cached || cached.version !== CACHE_VERSION || !cached.manifest) return false;
	const entries = Object.entries(cached.manifest);
	if (entries.length !== allFiles.length) return false;
	for (const f of allFiles) {
		const rec = cached.manifest[f.path];
		if (!rec || rec.mtimeMs !== f.mtimeMs || rec.size !== f.size) return false;
	}
	return true;
}

function finalizeRuntimeIndex(root, entries) {
	const N = Math.max(1, entries.length);
	const df = new Map();
	let totalLen = 0;

	const runtimeEntries = entries.map((e) => {
		const tokenSet = new Set(e.tokens);
		for (const t of tokenSet) {
			df.set(t, (df.get(t) || 0) + 1);
		}
		totalLen += tokenSet.size;
		return {
			...e,
			tokenSet,
			conceptSet: new Set(e.concepts),
			cardSet: new Set(e.cardNames),
			titleInfoLower: `${e.name} ${e.info}`.toLowerCase(),
		};
	});

	const avgLen = totalLen / N || 1;
	const idf = new Map();
	for (const [term, freq] of df) {
		idf.set(term, Math.log(1 + (N - freq + 0.5) / (freq + 0.5)));
	}

	return {
		gameDir: root,
		count: runtimeEntries.length,
		avgLen,
		idf,
		entries: runtimeEntries,
		byId: new Map(runtimeEntries.map((e) => [e.id, e])),
	};
}

function buildMultiIndex(gameDir, useDiskCache = true) {
	const root = resolve(gameDir);
	const charFiles = walkJs(join(root, "character"));
	const cardFiles = walkJs(join(root, "card"));
	const extFiles = walkJs(join(root, "extension"));
	const allFiles = [...charFiles, ...cardFiles, ...extFiles];

	const cacheFile = getCacheFilePath(root);
	if (useDiskCache && existsSync(cacheFile)) {
		try {
			const cached = JSON.parse(readFileSync(cacheFile, "utf8"));
			if (isCacheValid(cached, allFiles)) {
				return finalizeRuntimeIndex(root, cached.entries);
			}
		} catch {
			// 缓存损坏时忽略并重建
		}
	}

	const entries = [
		...collectFromFiles(root, charFiles, "native"),
		...collectFromFiles(root, extFiles, "extension"),
		...collectFromFiles(root, cardFiles, "card"),
	];

	if (useDiskCache) {
		try {
			mkdirSync(join(homedir(), ".noname-dev-kit", "cache"), { recursive: true });
			const manifest = {};
			for (const f of allFiles) {
				manifest[f.path] = { mtimeMs: f.mtimeMs, size: f.size };
			}
			writeFileSync(
				cacheFile,
				JSON.stringify({ version: CACHE_VERSION, gameDir: root, builtAt: new Date().toISOString(), manifest, entries }),
				"utf8",
			);
		} catch {
			// 磁盘缓存写入失败不影响主流程
		}
	}

	return finalizeRuntimeIndex(root, entries);
}

function getMultiIndex(gameDir, useDiskCache = true) {
	const root = resolve(gameDir);
	if (!INDEX_CACHE.has(root)) {
		INDEX_CACHE.set(root, buildMultiIndex(root, useDiskCache));
	}
	return INDEX_CACHE.get(root);
}

function readSnippetOnDemand(root, relFile, startLine, maxLines = 36) {
	try {
		const text = readFileSync(join(root, relFile), "utf8");
		const lines = text.split(/\r?\n/);
		return lines.slice(Math.max(0, startLine - 1), Math.min(lines.length, startLine - 1 + maxLines)).join("\n");
	} catch {
		return "";
	}
}

function detectPreferExt(cwd) {
	if (!cwd) return null;
	const norm = resolve(cwd).replace(/\\/g, "/");
	const m = norm.match(/\/extension\/([^/]+)/);
	return m ? m[1] : null;
}

/** 清空内存检索索引缓存。 */
export function clearSearchCache() {
	INDEX_CACHE.clear();
}

/**
 * 多源模糊参考检索。
 * @param {string} query 技能描述、模糊关键词、机制或技能/卡牌 ID
 * @param {object} [options]
 * @param {string} options.gameDir
 * @param {"all"|"native"|"extension"|"card"} [options.scope="all"]
 * @param {boolean} [options.byId=false]
 * @param {number} [options.top=5]
 * @param {string} [options.preferExt] 优先扩展名（默认尝试从 cwd 推断）
 * @param {boolean} [options.useCache=true] 是否使用磁盘缓存
 */
export function searchReference(query, options = {}) {
	const {
		gameDir,
		scope = "all",
		byId = false,
		top = 5,
		preferExt = detectPreferExt(process.cwd()),
		useCache = true,
	} = options;
	if (!gameDir || !existsSync(join(resolve(gameDir), "character"))) {
		return { ok: false, error: `无效的无名杀目录（缺 character/）：${gameDir}`, hits: [] };
	}
	const q = String(query || "").trim();
	if (!q) return { ok: true, query: q, totalIndexed: 0, hits: [] };

	const root = resolve(gameDir);
	const index = getMultiIndex(root, useCache);
	const pool = scope === "all" ? index.entries : index.entries.filter((e) => e.source === scope);

	if (byId || /^[a-zA-Z0-9_]+$/.test(q)) {
		const exact = pool.find((e) => e.id === q);
		if (exact) {
			return {
				ok: true,
				query: q,
				scope,
				totalIndexed: pool.length,
				hits: [
					{
						id: exact.id,
						source: exact.source,
						extName: exact.extName,
						name: exact.name,
						info: exact.info,
						file: exact.file,
						line: exact.line,
						score: 100,
						matchedConcepts: exact.concepts,
						quality: exact.quality,
						snippet: readSnippetOnDemand(root, exact.file, exact.line),
					},
				],
			};
		}
	}

	const qLower = q.toLowerCase();
	const qCards = extractCardNames(q);
	const qConcepts = [];
	const qExpandedTerms = new Set();
	for (const cg of SYNONYM_GROUPS) {
		if (cg.terms.some((t) => qLower.includes(t.toLowerCase()))) {
			qConcepts.push(cg);
			for (const t of cg.terms) qExpandedTerms.add(t);
		}
	}

	// 查询词拆分（空格分片用于多词覆盖度加权）
	const qParts = qLower.split(/[\s,，。；;、]+/).filter((p) => p.length >= 2);
	const qTokens = tokenize(q);
	const expandedTokens = new Set();
	for (const t of qExpandedTerms) {
		for (const tk of tokenize(t)) {
			if (!qTokens.has(tk)) expandedTokens.add(tk);
		}
	}

	const k1 = 1.5;
	const b = 0.75;
	const scored = [];

	for (const entry of pool) {
		let score = 0;
		const matchedConcepts = [];

		// 1. 牌名隔离精确匹配（绝不跨牌名扩展）
		let cardHit = 0;
		for (const cn of qCards) {
			if (entry.cardSet.has(cn)) {
				cardHit++;
				score += 30;
			}
		}

		// 2. 同义概念簇命中
		for (const cg of qConcepts) {
			if (entry.conceptSet.has(cg.name)) {
				score += cg.weight;
				matchedConcepts.push(cg.name);
			}
		}

		// 3. 短语与多分词覆盖
		if (entry.name.toLowerCase() === qLower || entry.info.toLowerCase().includes(qLower)) {
			score += 24;
		} else if (qParts.length > 1) {
			let partHits = 0;
			for (const part of qParts) {
				if (entry.titleInfoLower.includes(part)) partHits++;
			}
			if (partHits > 0) score += partHits * 8;
		}

		// 4. BM25 词元打分（原始查询词权重 1.0，扩展同义词权重 0.35）
		const normLen = 1 - b + b * (entry.tokenSet.size / index.avgLen);
		let bm25 = 0;
		for (const tk of qTokens) {
			if (entry.tokenSet.has(tk)) {
				const idf = index.idf.get(tk) || 0.5;
				bm25 += idf * ((1 + k1) / (1 + k1 * normLen));
			}
		}
		for (const tk of expandedTokens) {
			if (entry.tokenSet.has(tk)) {
				const idf = index.idf.get(tk) || 0.5;
				bm25 += 0.35 * idf * ((1 + k1) / (1 + k1 * normLen));
			}
		}
		score += Math.min(60, bm25 * 2.2);

		if (score <= 0) continue;

		// 5. 来源与扩展质量加权（目标扩展 > 原生 > 原生卡牌 > A级扩展 > B级扩展 > C级扩展）
		if (entry.source === "native") {
			score += 6;
		} else if (entry.source === "card") {
			score += 3;
		} else if (entry.source === "extension") {
			if (preferExt && entry.extName === preferExt) {
				score += 8;
			} else if (entry.quality?.grade === "A") {
				score += 2;
			} else if (entry.quality?.grade === "C") {
				score -= 8;
			}
		}

		if (score > 0 || cardHit > 0) {
			scored.push({
				entry,
				score: Math.round(score * 100) / 100,
				matchedConcepts,
			});
		}
	}

	scored.sort((a, b) => b.score - a.score);
	const hits = scored.slice(0, top).map(({ entry, score, matchedConcepts }) => ({
		id: entry.id,
		source: entry.source,
		extName: entry.extName,
		name: entry.name,
		info: entry.info,
		file: entry.file,
		line: entry.line,
		score,
		matchedConcepts,
		quality: entry.quality,
		snippet: readSnippetOnDemand(root, entry.file, entry.line),
	}));

	return {
		ok: true,
		query: q,
		scope,
		totalIndexed: pool.length,
		hits,
	};
}
