/**
 * L0-A 位图知识图谱 + L0-B 设计编排 + card 脚手架 + 底层引擎 AST 直查 集成测试。
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { designSkill } from "../src/core/kb/design.js";
import { extractElementsFromQuery, intersectElementBitmaps, lookupNativeCard } from "../src/core/kb/native.js";
import { engineLookup } from "../src/core/engine/lookup.js";
import { scaffold } from "../src/core/ops.js";

let passed = 0;
function test(name, fn) {
	fn();
	passed++;
	console.log(`  [PASS] ${name}`);
}

const REAL_GAME = "g:\\game\\noname\\resources\\app";

test("L0-A 元素抽取与 Uint32Array 位图微秒级交集 + 陷阱回链", () => {
	const els = extractElementsFromQuery("每回合限一次，当你使用基本牌指定目标后，你可以令此牌额外结算一次");
	const elIds = els.map((e) => e.id);
	assert.ok(elIds.includes("mech:effectCount"), `els: ${elIds}`);
	assert.ok(elIds.includes("flag:usable"), `els: ${elIds}`);

	const t0 = performance.now();
	const inter = intersectElementBitmaps(["mech:effectCount", "flag:usable"], { limit: 6 });
	const dt = performance.now() - t0;
	assert.equal(inter.ok, true);
	assert.ok(inter.count >= 5, `count: ${inter.count}`);
	assert.ok(dt < 50, `bitmap intersect took ${dt}ms`);
	assert.ok(inter.pitfalls.includes("P-effect-count-wuxie"), `pitfalls: ${inter.pitfalls}`);

	const cardHits = lookupNativeCard("推心置腹");
	assert.equal(cardHits[0].id, "tuixinzhifu");
	assert.equal(cardHits[0].type, "trick");
});

test("noname_scaffold('card') 生成合规卡牌骨架（技能/卡牌ID分离与 destroy/fullimage）", () => {
	const trick = scaffold("card", { idPrefix: "qunyou_", id: "dabai", title: "白", type: "trick", fullimage: true, destroy: "discardPile" });
	assert.equal(trick.ok, true);
	assert.equal(trick.id, "qunyou_dabai");
	assert.ok(trick.files["src/card/data.js"].includes("fullimage: true"));
	assert.ok(trick.files["src/card/data.js"].includes('destroy: "discardPile"'));
	assert.ok(trick.files["src/card/data.js"].includes("cardPrompt("));

	const equip = scaffold("card", { idPrefix: "qunyou_", id: "halberd", title: "方天", type: "equip", subtype: "equip1" });
	assert.ok(equip.files["src/card/data.js"].includes('skills: ["qunyou_halberd_skill"]'));
});

test("L0-B 蓝图按场景路由（自定义卡牌 / 原卡改写 / 自定义UI / 修改 / 从零设计）", () => {
	const c1 = designSkill("自定义卡牌 fullimage 与 cardPrompt，进入弃牌堆销毁", { gameDir: null });
	assert.ok(c1.l0b.blueprints.some((b) => b.id === "BP-custom-card"));

	const c2 = designSkill("使用【推心置腹】后额外交给手牌并改写流程", { gameDir: null });
	assert.ok(c2.l0b.blueprints.some((b) => b.id === "BP-card-flow-override"));
	assert.ok(c2.l0a.cardMatches.some((c) => c.id === "tuixinzhifu"));

	const c3 = designSkill("在提示框弹窗面板展示十周年UI统计信息，防止div重叠", { gameDir: null });
	assert.ok(c3.l0b.blueprints.some((b) => b.id === "BP-ui-panel-safe"));

	const c4 = designSkill("重构一段完全原创的奇异时空积分数值波动逻辑", { mode: "modify", gameDir: null });
	assert.ok(c4.l0b.blueprints.some((b) => b.id === "BP-from-scratch-protocol"));
	assert.ok(c4.l0b.blueprints.some((b) => b.module?.includes("Module 7")));
});

if (existsSync(join(REAL_GAME, "noname"))) {
	test("noname_engine_lookup 底层引擎源码 AST 直查（content:useCard / player:damage / get:itemtype）", () => {
		const r1 = engineLookup("content:useCard", { gameDir: REAL_GAME, top: 2 });
		assert.equal(r1.ok, true);
		assert.equal(r1.hits[0].name, "useCard");
		assert.ok(r1.hits[0].file.includes("content.js"));
		assert.ok(r1.hits[0].writes.includes("event.effectCount") || r1.hits[0].snippet.includes("useCard"), `writes: ${r1.hits[0].writes}`);

		const r2 = engineLookup("player:damage", { gameDir: REAL_GAME, top: 2 });
		assert.equal(r2.ok, true);
		assert.equal(r2.hits[0].name, "damage");
		assert.ok(r2.hits[0].file.includes("player.js"));
		assert.ok(r2.hits[0].writes.includes("next.player"));

		const r3 = engineLookup("get:itemtype", { gameDir: REAL_GAME, top: 2 });
		assert.equal(r3.ok, true);
		assert.equal(r3.hits[0].name, "itemtype");
	});

	test("designSkill 真实语料端到端联合检索", () => {
		const res = designSkill("每回合限一次，当你使用基本牌或普通锦囊牌指定目标后，你可以令此牌额外结算一次", {
			gameDir: REAL_GAME,
			top: 5,
		});
		assert.equal(res.ok, true);
		assert.ok(res.l0a.bitmapIntersection.totalMatchingSkills >= 5);
		assert.ok(res.l0a.linkedPitfalls.some((p) => p.id === "P-effect-count-wuxie"));
		assert.ok(res.l0a.aiGuides.length > 0 && res.l0a.presGuides.length > 0);
		assert.ok(res.l0a.choiceGuides.length > 0);
		assert.ok(res.l0b.references.native.length > 0);

		// 呈现与选择环节新规则直击验证（转换技太极标 / targetprompt / 防自触发 / 不同花色关缓存）
		const cw = designSkill("转换技，阳：造成伤害后摸两张牌；阴：使用牌后移动其场上一张牌，若触发角色是你可改为视为使用调虎离山", {
			gameDir: REAL_GAME,
		});
		assert.ok(cw.l0a.presGuides.some((p) => p.id === "PRES-02-zhuanhuanji-two"));
		assert.ok(cw.l0a.choiceGuides.some((c) => c.id === "CH-05-cost-recursion"));
		assert.ok(cw.l0a.choiceGuides.some((c) => c.id === "CH-07-special-apis"));
		assert.ok(cw.l0a.matchedElements.some((e) => e.id === "mech:moveCard"));

		const kw = designSkill("每回合结束时，你可选择一名其他角色，若进入过攻击范围使用顺手牵羊，重铸任意张不同花色的牌", {
			gameDir: REAL_GAME,
		});
		assert.ok(kw.l0a.presGuides.some((p) => p.id === "PRES-04-mark-limit-range"));
		assert.ok(kw.l0a.choiceGuides.some((c) => c.id === "CH-02-targetprompt"));
		assert.ok(kw.l0a.choiceGuides.some((c) => c.id === "CH-04-cache-complex"));

		// 全量审计新增规则路由验证（使命技/连线/弃置与交牌/选牌选人单对象/多人OL/sortBySeat）
		const comp = designSkill("使命技，出牌阶段，你可以弃置一张牌并选择至多两名角色同时亮出手牌", { gameDir: REAL_GAME });
		assert.ok(comp.l0a.presGuides.some((p) => p.id === "PRES-09-skill-panel-tags"));
		assert.ok(comp.l0a.choiceGuides.some((c) => c.id === "CH-08-discard-give-playercard"));
		assert.ok(comp.l0a.choiceGuides.some((c) => c.id === "CH-09-card-button-target"));
		assert.ok(comp.l0a.choiceGuides.some((c) => c.id === "CH-10-multiplayer-ol-processai"));
		assert.ok(comp.l0a.choiceGuides.some((c) => c.id === "CH-11-sort-includeout-dead"));
	});
}

console.log(`\n共通过 ${passed} 个 L0-A/L0-B/引擎直查测试`);
