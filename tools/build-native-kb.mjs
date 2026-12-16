/**
 * L0-A 原生知识图谱提取与位图构建器：
 * 直接用 acorn 解析 gameDir/{character,mode,card,noname/library/skill.js,noname/library/zhanfa.js}，
 * 补齐 native-atlas 缺失维度（ai 键/标记、hiddenCard、intro/markimage、变量绑定型 dynamicTranslate、
 * filterCard/filterTarget/init/onremove、card/* 完整卡牌体），并生成：
 *   - kb/native/skills-index.json   紧凑原生技能索引（无整段源码冗余）
 *   - kb/native/elements.jsonl      元素词典（Tier 1 泛用 / Tier 2 专有，含同义词、代表技能、关联坑 ID、高频共现）
 *   - kb/native/bitmaps.json        Uint32Array Base64 位图（微秒级多元素交集）
 *   - kb/native/cards.jsonl         原生卡牌实体索引（card/*.js）
 *   - kb/native/meta.json           构建统计元数据
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = resolve(HERE, "..");
const NATIVE_KB_DIR = join(KIT_ROOT, "kb", "native");

const PARSE_OPTIONS = {
	ecmaVersion: "latest",
	sourceType: "module",
	allowReturnOutsideFunction: true,
	allowAwaitOutsideFunction: true,
	locations: true,
	ranges: true,
};

const SKILL_FLAGS = [
	"limited",
	"juexingji",
	"zhuSkill",
	"locked",
	"forced",
	"direct",
	"silent",
	"frequent",
	"mark",
	"charlotte",
	"dutySkill",
	"hiddenSkill",
	"zhuanhuanji",
	"usable",
	"round",
	"firstDo",
	"forceDie",
	"noForceDie",
	"equipSkill",
	"unique",
	"persevereSkill",
	"inherit",
];

const KEY_APIS = new Set([
	"draw",
	"discard",
	"discardPlayerCard",
	"chooseToDiscard",
	"gain",
	"gainPlayerCard",
	"gainMultiple",
	"give",
	"useCard",
	"useCard2",
	"chooseToUse",
	"chooseUseTarget",
	"chooseToRespond",
	"respond",
	"damage",
	"recover",
	"recoverTo",
	"loseHp",
	"loseMaxHp",
	"gainMaxHp",
	"turnOver",
	"link",
	"chooseToCompare",
	"showCards",
	"viewCards",
	"judge",
	"chooseJudge",
	"swapHandcards",
	"swapEquip",
	"lose",
	"loseToDiscardpile",
	"addToExpansion",
	"addShownCards",
	"removeShownCards",
	"addJudge",
	"equip",
	"canUse",
	"hasUseTarget",
	"addMark",
	"removeMark",
	"markSkill",
	"unmarkSkill",
	"markAuto",
	"unmarkAuto",
	"markSkillCharacter",
	"addTip",
	"removeTip",
	"awakenSkill",
	"restoreSkill",
	"disableSkill",
	"enableSkill",
	"tempBanSkill",
	"addGaintag",
	"hasGaintag",
	"removeGaintag",
	"changeZhuanhuanji",
	"cardsGotoPile",
	"cardsGotoOrdering",
	"getBottomCards",
	"chooseCard",
	"chooseTarget",
	"chooseCardTarget",
	"chooseButton",
	"chooseControl",
	"chooseBool",
	"forResult",
	"moveCard",
	"canMoveCard",
]);

const SKIP_DIRS = new Set(["node_modules", "src", "image", "audio", "font", "layout", "game", ".git"]);

/** 元素中文别名与 PITFALL 关联表，供描述分词匹配与知识关联。 */
const CURATED_ELEMENT_META = {
	"mech:effectCount": {
		label: "额外结算 (effectCount)",
		aliases: ["额外结算", "相同结算", "结算两次", "多结算", "额外执行", "effectCount"],
		pitfalls: ["P-effect-count-wuxie", "P-card-flow-override"],
		summary: "在 useCard / useCardToPlayered 等事件上增减 trigger.effectCount 或父事件 effectCount，注意筛选掉无懈与非目标牌。",
	},
	"mech:directHit": {
		label: "不可响应 / 强中 (directHit)",
		aliases: ["不可响应", "不能响应", "不能被响应", "无法响应", "不能使用闪", "不能被无懈", "directHit", "directHit_ai"],
		pitfalls: [],
		summary: "通过 trigger.directHit.addArray(...) 或 nowuxie / directHit_ai 实现强制命中/禁无懈。",
	},
	"mech:pindian": {
		label: "拼点 (chooseToCompare)",
		aliases: ["拼点", "chooseToCompare", "fixedResult", "没赢", "赢者"],
		pitfalls: [],
		summary: "调用 player.chooseToCompare(target) 或多目标拼点，支持 fixedResult 固定拼点牌与 AI check。",
	},
	"mech:judge": {
		label: "判定与改判 (judge)",
		aliases: ["判定", "改判", "判定牌", "判定生效前", "judging", "directresult"],
		pitfalls: [],
		summary: "player.judge() 发起判定；改判监听 global: judge / player: judge 并替换 result 或卡牌。",
	},
	"mech:shownCards": {
		label: "手牌明置 (addShownCards)",
		aliases: ["明置", "暗置", "亮出手牌", "明置手牌", "addShownCards", "visible_"],
		pitfalls: [],
		summary: "使用 player.addShownCards(cards, 'visible_xxx') 明置手牌并加 visible_ 前缀 gaintag。",
	},
	"mech:expansion": {
		label: "置于武将牌上 (addToExpansion)",
		aliases: ["置于武将牌上", "置于其武将牌上", "移出游戏", "addToExpansion"],
		pitfalls: [],
		summary: "player.addToExpansion(cards, 'give'|'gain2', player).gaintag.add(...)，自动创建对应标记容器。",
	},
	"mech:pileBottom": {
		label: "牌堆底操作 (bottomCards / cardsGotoPile)",
		aliases: ["牌堆底", "置于牌堆底", "牌堆顶", "bottomCards", "getBottomCards", "cardsGotoPile"],
		pitfalls: [],
		summary: "取牌堆底用 get.bottomCards(n) 或 player.getBottomCards(n)，放回用 game.cardsGotoPile(..., () => ui.cardPile.appendChild(card))。",
	},
	"mech:gaintag": {
		label: "手牌标签 (gaintag)",
		aliases: ["gaintag", "牌标签", "标记为", "addGaintag", "hasGaintag"],
		pitfalls: [],
		summary: "用 player.addGaintag(cards, tag) 标记单张牌临时身份（如不计手牌上限、无距离限制），配 translate。",
	},
	"mech:swapHandcards": {
		label: "交换手牌 (swapHandcards)",
		aliases: ["交换手牌", "交换装备", "swapHandcards", "swapEquip"],
		pitfalls: [],
		summary: "直接调用 player.swapHandcards(target) 或 player.swapEquip(target)。",
	},
	"mech:extraTurn": {
		label: "额外回合 (insertTurn)",
		aliases: ["额外回合", "进行一个额外的回合", "额外出牌阶段", "insertTurn"],
		pitfalls: [],
		summary: "player.insertTurn() 插入额外回合，或 phaseUse 后插额外阶段。",
	},
	"mech:skipPhase": {
		label: "跳过阶段 (skip)",
		aliases: ["跳过摸牌阶段", "跳过出牌阶段", "跳过弃牌阶段", "跳过判定阶段", "phaseUse.skipped"],
		pitfalls: [],
		summary: "在 phaseBegin / phaseXxxBefore 中调用 trigger.skip() 或 event.getParent('phaseUse').skipped = true。",
	},
	"mech:forResult": {
		label: "异步等待结果 (.forResult)",
		aliases: ["选择是否", "forResult", "chooseBool", "chooseCard", "chooseTarget"],
		pitfalls: [],
		summary: "async content / cost 中用 await player.choose...().forResult() 获取标准 { bool, cards, targets }。",
	},
	"mech:viewAs": {
		label: "转化/印牌 (viewAs)",
		aliases: ["视为使用", "视为打出", "当做", "当作", "当【", "viewAs", "chooseButton"],
		pitfalls: [],
		summary: "静态转化写 viewAs 对象；动态印牌走 chooseButton + hiddenCard + backup/precontent 三件套。",
	},
	"mech:hiddenCard": {
		label: "印牌预检 (hiddenCard)",
		aliases: ["印牌响应", "hiddenCard", "视为使用闪", "视为使用无懈"],
		pitfalls: [],
		summary: "动态印牌或条件转化需要写顶层 hiddenCard(player, name) 以通过无懈/闪/桃响应预检。",
	},
	"pres:dynamicTranslate": {
		label: "动态描述 (dynamicTranslate)",
		aliases: ["动态描述", "dynamicTranslate", "描述变灰", "规则文本变化"],
		pitfalls: [],
		summary: "仅在规则文本会变时定义 lib.dynamicTranslate[id] 或角色包 dynamicTranslate 映射；不与 mark 混用。",
	},
	"pres:markimage": {
		label: "手牌上限/攻击范围图标标记 (markimage)",
		aliases: ["手牌上限", "攻击范围", "markimage", "handcard.png", "attackRange.png"],
		pitfalls: [],
		summary: "手牌上限/攻击范围增减主效果挂 markimage: 'image/card/handcard.png' | 'attackRange.png' + intro.markcount。",
	},
	"pres:intro": {
		label: "标记悬浮说明 (intro)",
		aliases: ["标记", "mark", "intro", "markAuto", "markSkill"],
		pitfalls: [],
		summary: "可见 mark 需有可用 intro（players / cards / expansion / limited / mark 或自定义 content）。",
	},
	"flag:zhuanhuanji": {
		label: "转换技 (zhuanhuanji + marktext:'☯')",
		aliases: ["转换技", "阳", "阴", "changeZhuanhuanji", "zhuanhuanji"],
		pitfalls: [],
		summary: "两态转换技固定写 zhuanhuanji:true + mark:true + marktext:'☯' + changeZhuanhuanji(skill)，配 dynamicTranslate firetext/bluetext；三态以上改用数字 state + markcount + $zhuanhuanji 止转。",
	},
	"mech:moveCard": {
		label: "移动场上牌 (moveCard / canMoveCard)",
		aliases: ["移动场上一张牌", "移动其场上", "移动场上", "moveCard", "canMoveCard"],
		pitfalls: [],
		summary: "先 player.canMoveCard(null, false, sourceTargets) 校验，再 await player.moveCard(actor, forced)；AI 用 canMoveCard(true, false, actor)。",
	},
	"mech:targetprompt": {
		label: "选目标效果标注 (targetprompt / targetprompt2)",
		aliases: ["targetprompt", "targetprompt2", "选目标字样", "不同效果"],
		pitfalls: [],
		summary: "选中目标时标牌名/顺序用 .set('targetprompt', fn|arr)；点击前标全部候选目标条件效果用 onChooseTarget + targetprompt2.add。",
	},
	"mech:choiceList": {
		label: "大面板多选 (chooseControl + choiceList)",
		aliases: ["选择一项", "choiceList", "chooseControlList"],
		pitfalls: [],
		summary: "长文案选项用 chooseControl().set('choiceList', [...]).set('controls', ['cancel2']) 或 chooseControlList；判断取消查 control !== 'cancel2'。",
	},
	"flag:limited": {
		label: "限定技 (limited)",
		aliases: ["限定技", "limited", "awakenSkill"],
		pitfalls: [],
		summary: "limited: true 自动补限定 mark 与动画，发动时调用 player.awakenSkill(event.name)。",
	},
	"flag:juexingji": {
		label: "觉醒技 (juexingji)",
		aliases: ["觉醒技", "juexingji", "觉醒"],
		pitfalls: [],
		summary: "juexingji: true + forced: true + unique: true（或条件判断）并调 player.awakenSkill(event.name)。",
	},
	"flag:locked": {
		label: "锁定技 (locked)",
		aliases: ["锁定技", "locked"],
		pitfalls: [],
		summary: "locked: true，若带触发或 mod 注意区分 forced: true（必发触发）与纯 mod 技能。",
	},
	"flag:round": {
		label: "每轮限一次 (round)",
		aliases: ["每轮限一次", "每轮限", "round"],
		pitfalls: [],
		summary: "引擎托管 round: 1 自动生成 _roundcount 倒计时标记并每轮重置。",
	},
	"flag:usable": {
		label: "每阶段/回合限次 (usable)",
		aliases: ["每回合限一次", "出牌阶段限一次", "每阶段限", "usable"],
		pitfalls: [],
		summary: "usable: 1 或函数由引擎自动统计次数；主动技与触发技均受 filterTrigger 约束。",
	},
	"flag:forceDie": {
		label: "死亡/离场可触发 (forceDie)",
		aliases: ["死亡时", "阵亡时", "离场", "forceDie"],
		pitfalls: [],
		summary: "死者自身需发动技能时配置 forceDie: true，并核对事件 player 与 isIn() 边界。",
	},
	"mod:maxHandcard": {
		label: "手牌上限修改 (mod.maxHandcard)",
		aliases: ["手牌上限", "不计入手牌上限", "maxHandcard", "ignoredHandcard"],
		pitfalls: [],
		summary: "mod.maxHandcard / mod.ignoredHandcard 需纯函数且防循环递归。",
	},
	"mod:targetInRange": {
		label: "无距离限制 (mod.targetInRange)",
		aliases: ["无距离限制", "距离视为1", "无视距离", "targetInRange", "attackRange"],
		pitfalls: [],
		summary: "mod.targetInRange 返回 true 可绕过距离/攻击范围检测。",
	},
	"mod:cardUsable": {
		label: "使用次数修改 (mod.cardUsable)",
		aliases: ["使用次数", "无次数限制", "额外使用杀", "cardUsable"],
		pitfalls: [],
		summary: "mod.cardUsable 可增减或返回 Infinity 放开次数上限。",
	},
	"ai:respondShan": {
		label: "响应闪 AI (ai.respondShan)",
		aliases: ["视为使用闪", "打出闪", "respondShan"],
		pitfalls: [],
		summary: "供闪技能需配 ai.respondShan + skillTagFilter，动态/条件印牌还需 hiddenCard。",
	},
	"ai:respondSha": {
		label: "响应杀 AI (ai.respondSha)",
		aliases: ["视为使用杀", "打出杀", "respondSha"],
		pitfalls: [],
		summary: "供杀技能需配 ai.respondSha + skillTagFilter。",
	},
	"ai:save": {
		label: "濒死求桃 AI (ai.save)",
		aliases: ["视为使用桃", "濒死", "救人", "ai.save"],
		pitfalls: [],
		summary: "求桃/救人技能需配 ai.save + skillTagFilter。",
	},
	"ai:wuxie": {
		label: "无懈预检 AI (ai.wuxie / hiddenWuxie)",
		aliases: ["视为使用无懈可击", "无懈可击", "ai.wuxie", "hiddenCard"],
		pitfalls: [],
		summary: "印无懈技能必须同时满足 hiddenCard 与 AI 预检路径。",
	},
	"ai:order": {
		label: "主动出牌优先级 (ai.order)",
		aliases: ["出牌阶段", "ai.order", "主动技AI"],
		pitfalls: [],
		summary: "主动技配显式 ai.order 决定 AI 出牌先后顺序。",
	},
};

function walkAst(node, visitor) {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const item of node) walkAst(item, visitor);
		return;
	}
	if (typeof node.type === "string") {
		if (visitor(node) === false) return;
	}
	for (const k of Object.keys(node)) {
		if (k === "loc" || k === "range" || k === "start" || k === "end") continue;
		const v = node[k];
		if (v && typeof v === "object") walkAst(v, visitor);
	}
}

function propertyName(prop) {
	if (!prop || prop.type !== "Property") return null;
	if (prop.key.type === "Identifier") return prop.key.name;
	if (prop.key.type === "Literal" && typeof prop.key.value === "string") return prop.key.value;
	return null;
}

function literalValue(node) {
	if (!node) return undefined;
	if (node.type === "Literal") return node.value;
	if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
	return undefined;
}

function collectBindings(ast) {
	const map = new Map();
	for (const stmt of ast.body) {
		if (stmt.type === "VariableDeclaration") {
			for (const decl of stmt.declarations) {
				if (decl.id?.type === "Identifier" && decl.init) map.set(decl.id.name, decl.init);
			}
		} else if (stmt.type === "ExpressionStatement" && stmt.expression.type === "AssignmentExpression") {
			const { left, right } = stmt.expression;
			if (left.type === "Identifier") map.set(left.name, right);
		}
	}
	return map;
}

function resolveStringArray(node, ctx, seen = new Set()) {
	if (!node) return null;
	if (node.type === "ArrayExpression") {
		const out = [];
		for (const item of node.elements) {
			const v = literalValue(item);
			if (typeof v === "string") out.push(v);
			else return null;
		}
		return out;
	}
	if (node.type === "Identifier") {
		if (seen.has(node.name)) return null;
		const next = ctx.bindings.get(node.name);
		if (!next) return null;
		const s = new Set(seen);
		s.add(node.name);
		return resolveStringArray(next, ctx, s);
	}
	return null;
}

function objectEntries(node, ctx, seen = new Set()) {
	if (!node) return { entries: new Map(), propNodes: new Map(), resolved: false };
	if (node.type === "ObjectExpression") {
		const entries = new Map();
		const propNodes = new Map();
		let resolved = true;
		for (const prop of node.properties) {
			if (prop.type === "SpreadElement") {
				const sub = objectEntries(prop.argument, ctx, seen);
				for (const [k, v] of sub.entries) entries.set(k, v);
				for (const [k, v] of sub.propNodes) propNodes.set(k, v);
				if (!sub.resolved) resolved = false;
			} else if (prop.type === "Property") {
				const k = propertyName(prop);
				if (k != null) {
					entries.set(k, prop.value);
					propNodes.set(k, prop);
				} else resolved = false;
			}
		}
		return { entries, propNodes, resolved };
	}
	if (node.type === "Identifier") {
		if (seen.has(node.name)) return { entries: new Map(), propNodes: new Map(), resolved: false };
		const next = ctx.bindings.get(node.name);
		if (!next) return { entries: new Map(), propNodes: new Map(), resolved: false };
		const s = new Set(seen);
		s.add(node.name);
		return objectEntries(next, ctx, s);
	}
	if (node.type === "CallExpression") {
		const c = node.callee;
		if (c.type === "Identifier" && c.name === "pick" && node.arguments.length === 2) {
			const src = objectEntries(node.arguments[0], ctx, seen);
			const names = resolveStringArray(node.arguments[1], ctx);
			if (src.resolved && names) {
				const entries = new Map();
				const propNodes = new Map();
				for (const k of names) {
					if (src.entries.has(k)) entries.set(k, src.entries.get(k));
					if (src.propNodes.has(k)) propNodes.set(k, src.propNodes.get(k));
				}
				return { entries, propNodes, resolved: true };
			}
		}
		if (
			c.type === "MemberExpression" &&
			c.object.type === "Identifier" &&
			c.object.name === "Object" &&
			c.property.type === "Identifier"
		) {
			if (c.property.name === "assign") {
				const entries = new Map();
				const propNodes = new Map();
				let resolved = true;
				for (const arg of node.arguments) {
					if (arg.type === "ObjectExpression" && arg.properties.length === 0) continue;
					const sub = objectEntries(arg, ctx, seen);
					for (const [k, v] of sub.entries) entries.set(k, v);
					for (const [k, v] of sub.propNodes) propNodes.set(k, v);
					if (!sub.resolved) resolved = false;
				}
				return { entries, propNodes, resolved };
			}
			if (c.property.name === "freeze" || c.property.name === "defineProperty") {
				return objectEntries(node.arguments[0], ctx, seen);
			}
		}
		if (
			c.type === "MemberExpression" &&
			c.property.type === "Identifier" &&
			c.property.name === "map" &&
			c.object.type === "CallExpression" &&
			c.object.callee.type === "MemberExpression" &&
			c.object.callee.object.name === "Object" &&
			c.object.callee.property.name === "values"
		) {
			const values = objectEntries(c.object.arguments[0], ctx, seen);
			const entries = new Map();
			const propNodes = new Map();
			let resolved = values.resolved;
			for (const valNode of values.entries.values()) {
				const modObj = objectEntries(valNode, ctx, seen);
				if (!modObj.resolved) resolved = false;
				const defNode = modObj.entries.get("default");
				if (!defNode) continue;
				const def = objectEntries(defNode, ctx, seen);
				for (const [k, v] of def.entries) entries.set(k, v);
				for (const [k, v] of def.propNodes) propNodes.set(k, v);
				if (!def.resolved) resolved = false;
			}
			return { entries, propNodes, resolved };
		}
	}
	if (node.type === "MemberExpression" && node.object.type === "Identifier" && node.property.type === "Literal") {
		const base = objectEntries(node.object, ctx, seen);
		const child = base.entries.get(node.property.value);
		if (child) return objectEntries(child, ctx, seen);
	}
	return { entries: new Map(), propNodes: new Map(), resolved: false };
}

function callbackReturnArg(fn, ctx) {
	if (!fn) return null;
	if (fn.body.type !== "BlockStatement") return fn.body;
	let fallback = null;
	for (const stmt of fn.body.body) {
		if (stmt.type === "ReturnStatement" && stmt.argument) {
			if (!fallback) fallback = stmt.argument;
			const obj = objectEntries(stmt.argument, ctx);
			if (obj.entries.has("skill") || obj.entries.has("card") || obj.entries.has("translate")) {
				return stmt.argument;
			}
		}
	}
	return fallback;
}

function listNativeFiles(gameDir) {
	const root = resolve(gameDir);
	const files = [];
	for (const dir of ["character", "mode", "card"]) {
		const base = join(root, dir);
		if (!existsSync(base)) continue;
		for (const name of readdirSync(base)) {
			if (SKIP_DIRS.has(name) || !name.endsWith(".js")) continue;
			const full = join(base, name);
			try {
				if (statSync(full).isFile()) files.push({ full, dir });
			} catch {
				/* ignore */
			}
		}
	}
	for (const extra of ["noname/library/skill.js", "noname/library/zhanfa.js"]) {
		const full = join(root, extra);
		if (existsSync(full)) files.push({ full, dir: "core" });
	}
	return files;
}

function stringList(node) {
	const lit = literalValue(node);
	if (typeof lit === "string") return [lit];
	if (node?.type === "ArrayExpression") {
		const out = [];
		for (const el of node.elements) {
			const v = literalValue(el);
			if (typeof v === "string") out.push(v);
		}
		return out;
	}
	return [];
}

function cleanDesc(raw) {
	return String(raw || "")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(/\$\{[^}]*\}/g, "…")
		.replace(/[ \t]+/g, " ")
		.replace(/\n+/g, "\n")
		.trim();
}

function scanApisAndSignals(codeNode, skipRanges, text) {
	const apis = new Set();
	const signals = new Set();
	walkAst(codeNode, (node) => {
		if (skipRanges.some((r) => node.start >= r.start && node.end <= r.end)) return false;
		if (node.type === "CallExpression") {
			let methodName = null;
			if (node.callee.type === "Identifier") methodName = node.callee.name;
			else if (node.callee.type === "MemberExpression" && node.callee.property.type === "Identifier") {
				methodName = node.callee.property.name;
			}
			if (methodName && KEY_APIS.has(methodName)) apis.add(methodName);
		}
		if (node.type === "MemberExpression" && node.property?.type === "Identifier") {
			const p = node.property.name;
			if (p === "effectCount") signals.add("effectCount");
			else if (p === "directHit") signals.add("directHit");
			else if (p === "nowuxie") signals.add("nowuxie");
			else if (p === "directHit_ai") signals.add("directHit_ai");
			else if (p === "skipped") signals.add("skipPhase");
			else if (p === "insertTurn") signals.add("extraTurn");
			else if (p === "bottomCards" || p === "getBottomCards") signals.add("pileBottom");
		}
	});
	// 补查字面文本特征（避免漏掉计算属性/模板拼接）
	const slice = text.slice(codeNode.start, codeNode.end);
	if (/\.effectCount\b/.test(slice)) signals.add("effectCount");
	if (/\.directHit\b/.test(slice)) signals.add("directHit");
	if (/\baddShownCards\b/.test(slice)) signals.add("shownCards");
	if (/\baddToExpansion\b/.test(slice)) signals.add("expansion");
	if (/\bchooseToCompare\b/.test(slice)) signals.add("pindian");
	if (/\bcardsGotoPile\b|bottomCards/.test(slice)) signals.add("pileBottom");
	if (/\binsertTurn\b/.test(slice)) signals.add("extraTurn");
	if (/\.forResult\s*\(/.test(slice)) signals.add("forResult");
	if (/\bchangeZhuanhuanji\b/.test(slice)) signals.add("zhuanhuanji");
	if (/\btargetprompt2?\b/.test(slice)) signals.add("targetprompt");
	if (/\bchoiceList\b/.test(slice)) signals.add("choiceList");
	if (/\bmoveCard\b/.test(slice)) signals.add("moveCard");
	return { apis: [...apis], signals: [...signals] };
}

function resolveObjNode(node, ctx, seen = new Set()) {
	if (!node) return null;
	if (node.type === "ObjectExpression") return node;
	if (node.type === "Identifier" && !seen.has(node.name)) {
		const next = ctx.bindings.get(node.name);
		if (!next) return null;
		const s = new Set(seen);
		s.add(node.name);
		return resolveObjNode(next, ctx, s);
	}
	return null;
}

function extractSkillRecord(id, node, ctx, meta, outSkills) {
	const codeNode = resolveObjNode(node, ctx) || node;
	const obj = objectEntries(node, ctx);
	const entries = obj.entries;

	const rawSub = entries.get("subSkill");
	const subCodeNode = resolveObjNode(rawSub, ctx);
	const skipRanges = subCodeNode ? [{ start: subCodeNode.start, end: subCodeNode.end }] : [];

	const flags = {};
	for (const fk of SKILL_FLAGS) {
		if (!entries.has(fk)) continue;
		const v = literalValue(entries.get(fk));
		flags[fk] = v === undefined ? "<expr>" : v;
	}

	const triggers = [];
	if (entries.has("trigger")) {
		const tObj = objectEntries(entries.get("trigger"), ctx);
		for (const [scope, valNode] of tObj.entries) {
			for (const ev of stringList(valNode)) {
				triggers.push(`${scope}:${ev}`);
			}
		}
	}

	const enable = entries.has("enable") ? stringList(entries.get("enable")) : [];
	const modKeys = [];
	if (entries.has("mod")) {
		const mObj = objectEntries(entries.get("mod"), ctx);
		for (const k of mObj.entries.keys()) modKeys.push(k);
	}

	const aiKeys = [];
	if (entries.has("ai")) {
		const aObj = objectEntries(entries.get("ai"), ctx);
		for (const k of aObj.entries.keys()) aiKeys.push(k);
	}

	const methods = [];
	for (const mk of [
		"filter",
		"filterCard",
		"filterTarget",
		"check",
		"cost",
		"content",
		"precontent",
		"chooseButton",
		"viewAs",
		"hiddenCard",
		"init",
		"onremove",
		"intro",
		"markcount",
		"markimage",
	]) {
		if (entries.has(mk)) methods.push(mk);
	}

	const pres = {};
	if (entries.has("marktext")) pres.marktext = literalValue(entries.get("marktext")) ?? "<expr>";
	if (entries.has("markimage")) pres.markimage = literalValue(entries.get("markimage")) ?? "<expr>";
	if (entries.has("intro")) {
		const iObj = objectEntries(entries.get("intro"), ctx);
		const ic = iObj.entries.get("content");
		pres.introContent = ic ? literalValue(ic) ?? "<fn>" : "<obj>";
		if (iObj.entries.has("markcount")) pres.markcount = true;
	}
	if (meta.dynamicTranslateSet.has(id)) pres.dynamicTranslate = true;

	const { apis, signals } = scanApisAndSignals(codeNode, skipRanges, meta.text);
	const tr = meta.translates;
	const name = tr.names.get(id) || "";
	const desc = tr.infos.get(id) || "";

	outSkills.push({
		id,
		parent: meta.parent || null,
		kind: meta.kind,
		file: meta.relFile,
		line: node.loc?.start?.line || 1,
		name,
		desc,
		flags,
		triggers,
		enable,
		modKeys,
		aiKeys,
		methods,
		pres,
		apis,
		signals,
	});

	if (rawSub) {
		const subObj = objectEntries(rawSub, ctx);
		for (const [subKey, subVal] of subObj.entries) {
			extractSkillRecord(`${id}_${subKey}`, subVal, ctx, { ...meta, parent: id }, outSkills);
		}
	}
}

export function buildNativeKb(gameDir) {
	const root = resolve(gameDir);
	if (!existsSync(join(root, "character"))) {
		throw new Error(`无效的无名杀目录：${gameDir}`);
	}
	mkdirSync(NATIVE_KB_DIR, { recursive: true });

	const files = listNativeFiles(root);
	const allSkills = [];
	const allCards = [];
	const globalDynamicTranslate = new Set();

	// 两轮：先收集所有 dynamicTranslate / translate 供包间合并，再统一生成记录
	const parsedFiles = [];
	for (const f of files) {
		let text;
		try {
			text = readFileSync(f.full, "utf8");
		} catch {
			continue;
		}
		let ast;
		try {
			ast = parse(text, PARSE_OPTIONS);
		} catch {
			continue;
		}
		const relFile = relative(root, f.full).replace(/\\/g, "/");
		const ctx = { bindings: collectBindings(ast) };
		const names = new Map();
		const infos = new Map();
		const dynSet = new Set();

		const scanObjTranslations = (objNode) => {
			const obj = objectEntries(objNode, ctx);
			for (const [k, vNode] of obj.entries) {
				let str = literalValue(vNode);
				if (str == null && vNode?.type === "TemplateLiteral") {
					str = vNode.quasis.map((q) => q.value.cooked ?? q.value.raw).join("${…}");
				}
				if (typeof str !== "string") continue;
				if (k.endsWith("_info")) {
					const sid = k.slice(0, -5);
					if (!infos.has(sid)) infos.set(sid, cleanDesc(str));
				} else if (!k.endsWith("_append") && !names.has(k)) {
					names.set(k, str);
				}
			}
		};

		const scanDynamicTranslate = (dtNode) => {
			const dtObj = objectEntries(dtNode, ctx);
			for (const k of dtObj.entries.keys()) {
				dynSet.add(k);
				globalDynamicTranslate.add(k);
			}
		};

		// 扫描导出对象与 game.import 返回对象里的 translate & dynamicTranslate
		walkAst(ast, (node) => {
			if (node.type === "CallExpression") {
				const c = node.callee;
				if (
					c.type === "MemberExpression" &&
					c.object.type === "Identifier" &&
					c.object.name === "game" &&
					c.property.type === "Identifier" &&
					c.property.name === "import"
				) {
					const fn = node.arguments[1];
					const ret = callbackReturnArg(fn, ctx);
					if (ret) {
						const topObj = objectEntries(ret, ctx);
						if (topObj.entries.has("translate")) scanObjTranslations(topObj.entries.get("translate"));
						if (topObj.entries.has("dynamicTranslate")) scanDynamicTranslate(topObj.entries.get("dynamicTranslate"));
					}
				}
			} else if (node.type === "Property") {
				const k = propertyName(node);
				if (k === "translate") scanObjTranslations(node.value);
				else if (k === "dynamicTranslate") scanDynamicTranslate(node.value);
			}
		});

		parsedFiles.push({ ...f, relFile, text, ast, ctx, translates: { names, infos }, dynamicTranslateSet: dynSet });
	}

	const seenSkillIds = new Set();
	for (const pf of parsedFiles) {
		pf.dynamicTranslateSet = new Set([...pf.dynamicTranslateSet, ...globalDynamicTranslate]);

		const registerSkillTable = (skillNode, kind) => {
			const sObj = objectEntries(skillNode, pf.ctx);
			for (const [id, valNode] of sObj.entries) {
				if (!/^[a-zA-Z_$][\w$]*$/.test(id) || seenSkillIds.has(id)) continue;
				seenSkillIds.add(id);
				extractSkillRecord(
					id,
					valNode,
					pf.ctx,
					{
						kind,
						relFile: pf.relFile,
						text: pf.text,
						translates: pf.translates,
						dynamicTranslateSet: pf.dynamicTranslateSet,
						parent: null,
					},
					allSkills,
				);
			}
		};

		const registerCardTable = (cardNode) => {
			const cObj = objectEntries(cardNode, pf.ctx);
			for (const [id, valNode] of cObj.entries) {
				if (!/^[a-zA-Z_$][\w$]*$/.test(id)) continue;
				const cardProps = objectEntries(valNode, pf.ctx).entries;
				const aiKeys = cardProps.has("ai") ? [...objectEntries(cardProps.get("ai"), pf.ctx).entries.keys()] : [];
				allCards.push({
					id,
					name: pf.translates.names.get(id) || id,
					info: pf.translates.infos.get(id) || "",
					type: literalValue(cardProps.get("type")) || null,
					subtype: literalValue(cardProps.get("subtype")) || null,
					enable: literalValue(cardProps.get("enable")) ?? (cardProps.has("enable") ? "<expr>" : null),
					selectTarget: literalValue(cardProps.get("selectTarget")) ?? (cardProps.has("selectTarget") ? "<expr>" : null),
					fullimage: literalValue(cardProps.get("fullimage")) ?? null,
					fullskin: literalValue(cardProps.get("fullskin")) ?? null,
					destroy: literalValue(cardProps.get("destroy")) ?? (cardProps.has("destroy") ? "<expr>" : null),
					toself: literalValue(cardProps.get("toself")) ?? null,
					multitarget: literalValue(cardProps.get("multitarget")) ?? null,
					skills: stringList(cardProps.get("skills")),
					aiKeys,
					hasFilterTarget: cardProps.has("filterTarget"),
					hasContent: cardProps.has("content"),
					hasCardPrompt: cardProps.has("cardPrompt"),
					file: pf.relFile,
					line: valNode.loc?.start?.line || 1,
				});
			}
		};

		// 1. game.import("character"|"mode"|"card")
		walkAst(pf.ast, (node) => {
			if (node.type !== "CallExpression") return;
			const c = node.callee;
			if (
				c.type === "MemberExpression" &&
				c.object.type === "Identifier" &&
				c.object.name === "game" &&
				c.property.type === "Identifier" &&
				c.property.name === "import"
			) {
				const kind = literalValue(node.arguments[0]);
				const fn = node.arguments[1];
				const ret = callbackReturnArg(fn, pf.ctx);
				if (!ret) return;
				const topObj = objectEntries(ret, pf.ctx);
				if (topObj.entries.has("skill")) registerSkillTable(topObj.entries.get("skill"), kind || pf.dir);
				if (topObj.entries.has("card")) registerCardTable(topObj.entries.get("card"));
			}
		});

		// 2. export default / export { x as default }
		for (const stmt of pf.ast.body) {
			let exp = null;
			if (stmt.type === "ExportDefaultDeclaration") exp = stmt.declaration;
			else if (stmt.type === "ExportNamedDeclaration" && stmt.specifiers) {
				const spec = stmt.specifiers.find((s) => s.exported?.name === "default");
				if (spec) exp = spec.local;
			}
			if (!exp) continue;
			if (exp.type === "FunctionDeclaration" || exp.type === "FunctionExpression" || exp.type === "ArrowFunctionExpression") {
				exp = callbackReturnArg(exp, pf.ctx);
			}
			const topObj = objectEntries(exp, pf.ctx);
			if (pf.relFile === "noname/library/skill.js") {
				registerSkillTable(exp, "core");
			} else {
				if (topObj.entries.has("skill")) registerSkillTable(topObj.entries.get("skill"), pf.dir);
				if (topObj.entries.has("card")) registerCardTable(topObj.entries.get("card"));
			}
		}

		// 3. zhanfa.js 的 _zhanfa 成员
		if (pf.relFile === "noname/library/zhanfa.js") {
			const zfNode = pf.ctx.bindings.get("_zhanfa");
			if (zfNode) {
				const zfObj = objectEntries(zfNode, pf.ctx);
				for (const [zfId, zfVal] of zfObj.entries) {
					const entryObj = objectEntries(zfVal, pf.ctx).entries;
					const trName = literalValue(entryObj.get("translate"));
					const trInfo = literalValue(entryObj.get("info"));
					if (trName) pf.translates.names.set(zfId, trName);
					if (trInfo) pf.translates.infos.set(zfId, cleanDesc(trInfo));
					const skNode = entryObj.get("skill");
					if (skNode && !seenSkillIds.has(zfId)) {
						seenSkillIds.add(zfId);
						extractSkillRecord(
							zfId,
							skNode,
							pf.ctx,
							{
								kind: "zhanfa",
								relFile: pf.relFile,
								text: pf.text,
								translates: pf.translates,
								dynamicTranslateSet: pf.dynamicTranslateSet,
								parent: null,
							},
							allSkills,
						);
					}
				}
			}
		}
	}

	// 构建元素倒排成员集，用于生成 Uint32Array 位图与统计
	const elementMembers = new Map(); // elId -> Set<intIdx>
	const elementMeta = new Map(); // elId -> { category, label, aliases, pitfalls, summary }

	const ensureEl = (elId, category, label) => {
		if (!elementMembers.has(elId)) {
			elementMembers.set(elId, new Set());
			const cur = CURATED_ELEMENT_META[elId];
			elementMeta.set(elId, {
				category,
				label: cur?.label || label,
				aliases: cur?.aliases || [label],
				pitfalls: cur?.pitfalls || [],
				summary: cur?.summary || "",
			});
		}
		return elementMembers.get(elId);
	};

	const N = allSkills.length;
	const wordCount = Math.ceil(N / 32);

	const compactIndex = allSkills.map((sk, idx) => {
		const els = [];
		const addEl = (elId, cat, lbl) => {
			ensureEl(elId, cat, lbl).add(idx);
			els.push(elId);
		};

		for (const t of sk.triggers) addEl(`trig:${t}`, "trigger", `时机 ${t}`);
		for (const en of sk.enable) addEl(`enable:${en}`, "enable", `主动/启用 ${en}`);
		for (const mk of sk.modKeys) addEl(`mod:${mk}`, "mod", `mod.${mk}`);
		for (const ak of sk.aiKeys) addEl(`ai:${ak}`, "ai", `ai.${ak}`);
		for (const fk of Object.keys(sk.flags)) addEl(`flag:${fk}`, "flag", fk);
		for (const sg of sk.signals) addEl(`mech:${sg}`, "mechanic", sg);
		for (const ap of sk.apis) addEl(`api:${ap}`, "api", ap);
		if (sk.methods.includes("hiddenCard")) addEl("mech:hiddenCard", "mechanic", "hiddenCard");
		if (sk.methods.includes("viewAs")) addEl("mech:viewAs", "mechanic", "viewAs");
		if (sk.methods.includes("filterCard")) addEl("method:filterCard", "mechanic", "filterCard");
		if (sk.methods.includes("filterTarget")) addEl("method:filterTarget", "mechanic", "filterTarget");
		if (sk.methods.includes("init")) addEl("method:init", "mechanic", "init");
		if (sk.methods.includes("onremove")) addEl("method:onremove", "mechanic", "onremove");
		if (sk.pres.dynamicTranslate) addEl("pres:dynamicTranslate", "presentation", "dynamicTranslate");
		if (sk.pres.markimage) addEl("pres:markimage", "presentation", "markimage");
		if (sk.pres.introContent || sk.methods.includes("intro")) addEl("pres:intro", "presentation", "intro");
		if (sk.pres.marktext) addEl("pres:marktext", "presentation", "marktext");

		return {
			i: idx,
			id: sk.id,
			parent: sk.parent,
			n: sk.name,
			d: sk.desc,
			f: sk.file,
			l: sk.line,
			k: sk.kind,
			ai: sk.aiKeys,
			m: sk.methods,
			pr: Object.keys(sk.pres).length ? sk.pres : undefined,
			els,
		};
	});

	// 挑选各元素代表性原生技能（优先有中文描述、顶层、非 old_/diy_、有 AI 字段）
	const qualityRank = (idx) => {
		const s = compactIndex[idx];
		let r = 0;
		if (s.d) r += 20;
		if (s.n) r += 10;
		if (!s.parent) r += 8;
		if (s.k === "character") r += 6;
		if (s.ai.length > 0) r += 5;
		if (!/^(?:old_|diy_|ns|pot|tw|dc_?old)/.test(s.id)) r += 3;
		return r;
	};

	// 自动从 kb/pitfalls/*.jsonl 双向关联陷阱到元素图谱
	const pitfallsByEl = new Map();
	const pitfallDir = join(KIT_ROOT, "kb", "pitfalls");
	if (existsSync(pitfallDir)) {
		const addPF = (elId, pid) => {
			if (!pitfallsByEl.has(elId)) pitfallsByEl.set(elId, new Set());
			pitfallsByEl.get(elId).add(pid);
		};
		for (const fn of readdirSync(pitfallDir)) {
			if (!fn.endsWith(".jsonl")) continue;
			const lines = readFileSync(join(pitfallDir, fn), "utf8").split(/\r?\n/);
			for (const ln of lines) {
				if (!ln.trim() || ln.startsWith("#")) continue;
				try {
					const rec = JSON.parse(ln);
					for (const elId of rec.applies?.elements || []) addPF(elId, rec.id);
					for (const ap of rec.applies?.api || []) addPF(`api:${ap}`, rec.id);
				} catch {
					/* ignore */
				}
			}
		}
	}

	// 为元素筛选（保留 freq >= 3 或有 CURATED_ELEMENT_META 定义的）并构建位图
	const elementsOut = [];
	const bitmapsOut = {};
	for (const [elId, memberSet] of elementMembers) {
		const freq = memberSet.size;
		if (freq < 3 && !CURATED_ELEMENT_META[elId]) continue;
		const meta = elementMeta.get(elId);
		const words = new Uint32Array(wordCount);
		for (const idx of memberSet) {
			words[idx >>> 5] |= 1 << (idx & 31);
		}
		bitmapsOut[elId] = Buffer.from(words.buffer, words.byteOffset, words.byteLength).toString("base64");

		const sortedMembers = [...memberSet].sort((a, b) => qualityRank(b) - qualityRank(a));
		const benchmarks = sortedMembers.slice(0, 6).map((idx) => ({
			id: compactIndex[idx].id,
			name: compactIndex[idx].n || compactIndex[idx].id,
			file: compactIndex[idx].f,
			line: compactIndex[idx].l,
		}));

		const mergedPitfalls = new Set([...(meta.pitfalls || []), ...(pitfallsByEl.get(elId) || [])]);

		elementsOut.push({
			id: elId,
			category: meta.category,
			label: meta.label,
			tier: freq > 250 ? 1 : 2,
			freq,
			aliases: meta.aliases,
			summary: meta.summary,
			pitfalls: [...mergedPitfalls],
			benchmarks,
		});
	}
	elementsOut.sort((a, b) => b.freq - a.freq);

	writeFileSync(join(NATIVE_KB_DIR, "skills-index.json"), JSON.stringify(compactIndex), "utf8");
	writeFileSync(join(NATIVE_KB_DIR, "elements.jsonl"), elementsOut.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
	writeFileSync(
		join(NATIVE_KB_DIR, "bitmaps.json"),
		JSON.stringify({ skillCount: N, wordCount, bitmaps: bitmapsOut }),
		"utf8",
	);
	writeFileSync(join(NATIVE_KB_DIR, "cards.jsonl"), allCards.map((c) => JSON.stringify(c)).join("\n") + "\n", "utf8");

	const metaSummary = {
		builtAt: new Date().toISOString(),
		gameDir: root,
		skillsCount: N,
		cardsCount: allCards.length,
		elementsCount: elementsOut.length,
		tier1Count: elementsOut.filter((e) => e.tier === 1).length,
		tier2Count: elementsOut.filter((e) => e.tier === 2).length,
		dynamicTranslateCount: allSkills.filter((s) => s.pres.dynamicTranslate).length,
		withAiCount: allSkills.filter((s) => s.aiKeys.length > 0).length,
		withHiddenCardCount: allSkills.filter((s) => s.methods.includes("hiddenCard")).length,
		withIntroCount: allSkills.filter((s) => s.methods.includes("intro")).length,
	};
	writeFileSync(join(NATIVE_KB_DIR, "meta.json"), JSON.stringify(metaSummary, null, 2), "utf8");
	return metaSummary;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	const gameDir = process.argv[2] || "g:\\game\\noname\\resources\\app";
	const t0 = Date.now();
	const summary = buildNativeKb(gameDir);
	console.log(`Built L0-A native KB in ${Date.now() - t0}ms:`);
	console.log(JSON.stringify(summary, null, 2));
}
