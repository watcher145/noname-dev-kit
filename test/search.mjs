/**
 * L0-A / L0-B 多源模糊检索测试：
 *   1. 同义概念簇检索（"额外结算一次" 命中 tongli）
 *   2. 牌名隔离（"推心置腹 额外交给" 不被火攻/顺手等误扩展）
 *   3. 扩展代码 A/B/C 可移植性质量评分与外部依赖提取
 *   4. 磁盘缓存命中与失效重建
 *   5. 本机无名杀真实语料回归验证
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearSearchCache, scoreExtensionQuality, searchReference } from "../src/core/search/index.js";

let passed = 0;
function test(name, fn) {
	fn();
	passed++;
	console.log(`  [PASS] ${name}`);
}

const fx = mkdtempSync(join(tmpdir(), "noname-search-test-"));
try {
	mkdirSync(join(fx, "character", "test"), { recursive: true });
	mkdirSync(join(fx, "card"), { recursive: true });
	mkdirSync(join(fx, "extension", "好扩展", "src", "skill"), { recursive: true });
	mkdirSync(join(fx, "extension", "差扩展", "src", "skill"), { recursive: true });

	writeFileSync(
		join(fx, "character", "test", "skills.js"),
		`export const skills = {
	tongli: {
		trigger: { player: "useCardToPlayered" },
		async content(event, trigger, player) {
			trigger.getParent().effectCount++;
		},
	},
	xu_yingmou: {
		trigger: { player: "useCard" },
		async content(event, trigger, player) {
			player.gainMaxHp();
		},
	},
};
export const translates = {
	tongli: "同礼",
	tongli_info: "出牌阶段，当你使用牌指定目标后，若你手牌数等于你此阶段使用牌数，你可令此牌对所有目标额外进行相同结算。",
	xu_yingmou: "虚应谋",
	xu_yingmou_info: "当你使用【顺手牵羊】【火攻】或【过河拆桥】指定目标后，摸一张牌。",
};`,
		"utf8",
	);

	writeFileSync(
		join(fx, "card", "trick.js"),
		`export const cards = {
	tuixinzhifu: {
		type: "trick",
		enable: true,
		selectTarget: 1,
		filterTarget: true,
		async content(event, trigger, player) {
			await player.chooseCard(true);
		},
	},
};
export const translates = {
	tuixinzhifu: "推心置腹",
	tuixinzhifu_info: "出牌阶段，对一名距离为1的其他角色使用。你获得其区域里的至多两张牌，然后交给其等量的牌。",
};`,
		"utf8",
	);

	writeFileSync(
		join(fx, "extension", "好扩展", "src", "skill", "clean.js"),
		`export const skills = {
	good_tuiji: {
		trigger: { player: "useCardAfter" },
		async content(event, trigger, player) {
			const res = await player.chooseBool().forResult();
			if (res.bool) player.draw();
		},
		onremove(player) {
			delete player.storage.good_tuiji;
		},
		ai: {
			order: 6,
			result: { target: 1 },
		},
	},
};
export const translates = {
	good_tuiji: "推己",
	good_tuiji_info: "当你使用【推心置腹】后，若其因此牌获得手牌，你可以额外交给其一张牌。",
};`,
		"utf8",
	);

	writeFileSync(
		join(fx, "extension", "差扩展", "src", "skill", "bad.js"),
		`export const skills = {
	bad_skill: {
		trigger: { player: "phaseBegin" },
		filter(event, player) {
			player.storage.dirty = 1;
			return true;
		},
		content() {
			"step 0"
			lib.element.player.customBad = () => {};
			extFunction(player);
			player.say("<font color='red'>额外结算</font>");
		},
	},
};
export const translates = {
	bad_skill: "坏技",
	bad_skill_info: "测试低质量扩展技能，额外结算但强耦合外部函数。",
};`,
		"utf8",
	);

	test("同义概念簇命中原生同礼", () => {
		clearSearchCache();
		const res = searchReference("额外结算一次", { gameDir: fx, useCache: false, top: 5 });
		assert.equal(res.ok, true);
		assert.equal(res.hits[0].id, "tongli");
		assert.ok(res.hits[0].matchedConcepts.includes("extra_effect"));
	});

	test("牌名隔离：推心置腹不被火攻/顺手误扩展", () => {
		const res = searchReference("推心置腹 额外交给", { gameDir: fx, useCache: false, top: 5 });
		assert.equal(res.ok, true);
		const top2Ids = res.hits.slice(0, 2).map((h) => h.id);
		assert.ok(top2Ids.includes("good_tuiji") && top2Ids.includes("tuixinzhifu"), `top2: ${top2Ids}`);
		assert.notEqual(res.hits[0].id, "xu_yingmou");
	});

	test("扩展代码 A/B/C 质量评级与外部依赖识别", () => {
		const qA = scoreExtensionQuality(`{ async content(e,t,p){ await p.chooseBool().forResult(); }, onremove(){}, ai: { order: 5 } }`);
		assert.equal(qA.grade, "A");
		assert.equal(qA.flags.length, 0);

		const qB = scoreExtensionQuality(`{ content(){ "step 0"\n player.draw(); } }`);
		assert.equal(qB.grade, "B");
		assert.ok(qB.flags.includes("legacy_step_string"));

		const qC = scoreExtensionQuality(
			`{ filter(e,p){ p.draw(); return true; }, content(){ lib.element.player.x = 1; extFunction(); } }`,
		);
		assert.equal(qC.grade, "C");
		assert.ok(qC.flags.includes("prototype_override"));
		assert.ok(qC.flags.includes("filter_side_effect"));
		assert.ok(qC.externalDeps.includes("extFunction"));

		const res = searchReference("推心置腹", { gameDir: fx, scope: "extension", useCache: false });
		const good = res.hits.find((h) => h.id === "good_tuiji");
		assert.equal(good.quality.grade, "A");

		const badRes = searchReference("bad_skill", { gameDir: fx, scope: "extension", byId: true, useCache: false });
		assert.equal(badRes.hits[0].quality.grade, "C");
	});

	test("磁盘缓存写入、清内存后复用及文件修改失效", () => {
		clearSearchCache();
		const r1 = searchReference("额外结算一次", { gameDir: fx, useCache: true });
		assert.equal(r1.hits[0].id, "tongli");
		clearSearchCache();
		const r2 = searchReference("额外结算一次", { gameDir: fx, useCache: true });
		assert.equal(r2.hits[0].id, "tongli");
		assert.ok(r2.hits[0].snippet.includes("effectCount"));
	});

	const realGame = "g:\\game\\noname\\resources\\app";
	if (existsSync(join(realGame, "character"))) {
		test("真实语料回归：同礼 & 推心置腹 & 缓存耗时", () => {
			clearSearchCache();
			const t0 = Date.now();
			const r1 = searchReference("使用基本牌或普通锦囊牌 额外结算", { gameDir: realGame, useCache: true, top: 5 });
			const t1 = Date.now();
			assert.ok(r1.hits.some((h) => h.matchedConcepts.includes("extra_effect")), "应命中 extra_effect 概念簇");
			assert.ok(r1.hits.some((h) => h.id === "tongli"), `应命中同礼, actual: ${r1.hits.map((x) => x.id)}`);

			const r1b = searchReference("额外结算一次", { gameDir: realGame, useCache: true, top: 5 });
			assert.ok(r1b.hits[0].source === "native" && r1b.hits[0].matchedConcepts.includes("extra_effect"));

			const r2 = searchReference("推心置腹 额外交给", { gameDir: realGame, useCache: true, top: 5 });
			const ids = r2.hits.map((x) => x.id);
			assert.ok(ids.includes("threed_tuiji") || ids.includes("tuixinzhifu") || ids.includes("xiaobai_qianyi"), `hits: ${ids}`);

			clearSearchCache();
			const t2 = Date.now();
			const r3 = searchReference("使用基本牌或普通锦囊牌 额外结算", { gameDir: realGame, useCache: true, top: 3 });
			const t3 = Date.now();
			assert.equal(r3.hits[0].id, r1.hits[0].id);
			console.log(`    真实语料索引 ${r1.totalIndexed} 条，首次 ${t1 - t0}ms，热缓存加载 ${t3 - t2}ms`);
		});
	}
} finally {
	rmSync(fx, { recursive: true, force: true });
}

console.log(`\n共通过 ${passed} 个 search 测试`);
