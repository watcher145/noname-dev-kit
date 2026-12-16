/**
 * 技能/卡牌设计编排器（noname_design_skill）：
 * 按 L0-A 位图知识图谱 -> AI 与呈现规范 -> L0-B 扩展模糊检索与质量评级 -> 蓝图脚手架与关联陷阱
 * 一站式输出紧凑的技能开发设计简报。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { searchReference } from "../search/index.js";
import { getPitfall } from "./load.js";
import { extractElementsFromQuery, getElementInfo, intersectElementBitmaps, lookupNativeCard } from "./native.js";
import { triage } from "./triage.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = resolve(HERE, "..", "..", "..");
const KB_DIR = join(KIT_ROOT, "kb");

function readJson(file) {
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

function readJsonl(file) {
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split(/\r?\n/)
		.filter((l) => l.trim() && !l.startsWith("#"))
		.map((l) => JSON.parse(l));
}

export function designSkill(description, options = {}) {
	const { gameDir = null, mode = "create", preferExt = null, top = 6 } = options;
	const desc = String(description || "").trim();
	if (!desc) return { ok: false, error: "请提供技能或卡牌设计描述" };

	// 1. L0-A 元素抽取与 Uint32Array 位图交集
	const matchedElements = extractElementsFromQuery(desc);
	const tier2AndTop = matchedElements.slice(0, 4).map((e) => e.id);
	const bitmapResult = tier2AndTop.length ? intersectElementBitmaps(tier2AndTop, { limit: 6 }) : null;

	const elementBriefs = matchedElements.slice(0, 6).map((m) => {
		const info = getElementInfo(m.id);
		return {
			id: m.id,
			label: m.label,
			tier: m.tier,
			freq: m.freq,
			summary: info?.summary || "",
			benchmarks: (info?.benchmarks || []).slice(0, 3),
		};
	});

	// 2. 双向关联陷阱 + 分诊补查
	const pitfallMap = new Map();
	for (const pid of bitmapResult?.pitfalls || []) {
		const p = getPitfall(pid);
		if (p) pitfallMap.set(pid, { id: p.id, title: p.title, fix: p.fix, severity: p.severity });
	}
	const triageRes = triage(desc, { top: 4 });
	for (const hit of triageRes.hits || []) {
		if (!pitfallMap.has(hit.id)) {
			pitfallMap.set(hit.id, { id: hit.id, title: hit.title, fix: hit.fix, severity: hit.severity });
		}
	}

	// 3. 卡牌检索与卡牌制作/改写指引
	const cardMatches = [];
	const cardNamesInDesc = [];
	const bm = desc.match(/【([^】]{1,12})】/g);
	if (bm) {
		for (const b of bm) cardNamesInDesc.push(b.slice(1, -1));
	}
	for (const cn of ["推心置腹", "兵临城下", "树上开花", "火攻", "五谷丰登", "顺手牵羊", "过河拆桥", "乐不思蜀", "兵粮寸断"]) {
		if (desc.includes(cn) && !cardNamesInDesc.includes(cn)) cardNamesInDesc.push(cn);
	}
	for (const cn of cardNamesInDesc) {
		for (const c of lookupNativeCard(cn, { top: 2 })) {
			cardMatches.push({ id: c.id, name: c.name, type: c.type, file: c.file, line: c.line });
		}
	}

	// 4. AI、呈现与选择环节规范匹配
	const aiAll = readJsonl(join(KB_DIR, "native", "ai-patterns.jsonl"));
	const presAll = readJsonl(join(KB_DIR, "native", "presentation.jsonl"));
	const choiceAll = readJsonl(join(KB_DIR, "native", "choice-patterns.jsonl"));
	const aiGuides = [];
	const presGuides = [];
	const choiceGuides = [];

	const hasRespond = /视为使用|视为打出|无懈|闪|桃|杀/.test(desc);
	const hasActive = /出牌阶段/.test(desc);
	const hasTrigger = /当|后|时/.test(desc);
	if (hasTrigger) aiGuides.push(aiAll.find((x) => x.id === "AI-01-trigger"));
	if (hasActive) aiGuides.push(aiAll.find((x) => x.id === "AI-02-active"));
	if (hasRespond) aiGuides.push(aiAll.find((x) => x.id === "AI-03-respond"));
	if (/伤害|杀|体力|濒死/.test(desc)) aiGuides.push(aiAll.find((x) => x.id === "AI-04-combat"));

	presGuides.push(presAll.find((x) => x.id === "PRES-01-decision"));
	if (/转换技|阳|阴/.test(desc)) presGuides.push(presAll.find((x) => x.id === "PRES-02-zhuanhuanji-two"));
	if (/三态|多态|态\d|阶段切换|循环切换/.test(desc)) presGuides.push(presAll.find((x) => x.id === "PRES-03-zhuanhuanji-multi"));
	if (/手牌上限|攻击范围/.test(desc)) presGuides.push(presAll.find((x) => x.id === "PRES-04-mark-limit-range"));
	if (/失效|禁用|觉醒/.test(desc)) presGuides.push(presAll.find((x) => x.id === "PRES-05-disable-greying"));
	if (/转换技|动态描述|划线|人数|档位|次数/.test(desc)) presGuides.push(presAll.find((x) => x.id === "PRES-06-dynamic-translate"));
	if (/明置|暗置|武将牌上|扣置|标记牌/.test(desc)) presGuides.push(presAll.find((x) => x.id === "PRES-07-cards-zones"));
	presGuides.push(presAll.find((x) => x.id === "PRES-08-translation"));
	if (/限定技|觉醒技|锁定技|使命技|持恒技|宗族技|主公技|隐匿技|武将/.test(desc)) {
		presGuides.push(presAll.find((x) => x.id === "PRES-09-skill-panel-tags"));
	}
	if (/一名.*角色|多名|觉醒|限定|使命|伤害/.test(desc)) {
		presGuides.push(presAll.find((x) => x.id === "PRES-10-visual-feedback-line"));
	}
	if (/记住|指定.*角色|标记/.test(desc)) {
		presGuides.push(presAll.find((x) => x.id === "PRES-11-mark-avatar-custom"));
	}

	choiceGuides.push(choiceAll.find((x) => x.id === "CH-01-forresult-dispatch"));
	if (/选择.*角色|一名.*角色|分别|若/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-02-targetprompt"));
	if (/选择一项|选项|改为|摸.*或|或.*摸|回复.*或/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-03-control-prompt"));
	if (/不同花色|不同颜色|不同势力|不同点数|不同类别|各不相同/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-04-cache-complex"));
	if (/可以|视为使用|转换技/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-05-cost-recursion"));
	choiceGuides.push(choiceAll.find((x) => x.id === "CH-06-ai-contracts"));
	if (/拼点|移动.*场上|牌堆顶|观看|排列|摸一张牌或回复/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-07-special-apis"));
	if (/弃置|交给|获得其|区域/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-08-discard-give-playercard"));
	if (/一张牌并|牌并选择|将一张.*交给/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-09-card-button-target"));
	if (/同时|所有角色|每名角色|各自/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-10-multiplayer-ol-processai"));
	if (/任意名|至多.*名|各自|依次|移出游戏|阵亡|死亡/.test(desc)) choiceGuides.push(choiceAll.find((x) => x.id === "CH-11-sort-includeout-dead"));

	// 5. L0-B 多源模糊检索与扩展可移植性评级 + 蓝图匹配
	let references = { native: [], card: [], extension: [] };
	if (gameDir && existsSync(join(resolve(gameDir), "character"))) {
		const refRes = searchReference(desc, { gameDir, scope: "all", preferExt, top });
		for (const h of refRes.hits || []) {
			const brief = {
				id: h.id,
				name: h.name,
				info: h.info,
				file: h.file,
				line: h.line,
				score: h.score,
				quality: h.quality || null,
			};
			if (h.source === "native") references.native.push(brief);
			else if (h.source === "card") references.card.push(brief);
			else references.extension.push(brief);
		}
	}

	const blueprints = [];
	if (/自定义牌|制作卡牌|fullimage|cardPrompt|装备牌|延时锦囊|destroy/.test(desc)) {
		const bp = readJson(join(KB_DIR, "blueprints", "custom-card.json"));
		const guide = readJson(join(KB_DIR, "guides", "card-authoring.json"));
		if (bp) blueprints.push(bp);
		if (guide) blueprints.push({ id: "GUIDE-card-authoring", ...guide.partA_custom_card_authoring });
	}
	if (cardMatches.length > 0 && /额外|改为|亮出|牌堆底|流程/.test(desc)) {
		const bp = readJson(join(KB_DIR, "blueprints", "card-flow-override.json"));
		const guide = readJson(join(KB_DIR, "guides", "card-authoring.json"));
		if (bp) blueprints.push(bp);
		if (guide) blueprints.push({ id: "GUIDE-card-flow-rewrite", ...guide.partB_native_card_flow_rewrite });
	}
	if (/弹窗|面板|界面|提示框|div|table|十周年UI/.test(desc)) {
		const bp = readJson(join(KB_DIR, "blueprints", "ui-panel-safe.json"));
		if (bp) blueprints.push(bp);
	}
	if (mode === "modify" || /修改|重构|失效/.test(desc)) {
		const guide = readJson(join(KB_DIR, "guides", "modify-and-lifecycle.json"));
		if (guide) blueprints.push(guide);
	}
	if (!bitmapResult || bitmapResult.count === 0) {
		const bp = readJson(join(KB_DIR, "blueprints", "from-scratch-protocol.json"));
		if (bp) blueprints.push(bp);
	}

	return {
		ok: true,
		mode,
		description: desc,
		l0a: {
			matchedElements: elementBriefs,
			bitmapIntersection: bitmapResult
				? {
						queried: bitmapResult.queried,
						fallbackUsed: bitmapResult.fallbackUsed,
						totalMatchingSkills: bitmapResult.count,
						topBenchmarks: bitmapResult.skills,
						cooccurs: bitmapResult.cooccurs,
					}
				: null,
			cardMatches,
			aiGuides: aiGuides.filter(Boolean),
			presGuides: presGuides.filter(Boolean),
			choiceGuides: choiceGuides.filter(Boolean),
			linkedPitfalls: [...pitfallMap.values()],
		},
		l0b: {
			references,
			blueprints,
		},
		nextStepTip:
			"如需查看原生事件属性或 Player 方法签名，调用 noname_engine_lookup（如 'content:useCard' 或 'player:damage'）；读取原生或扩展参考源码可用 read_file 按 file:line 定位。",
	};
}
