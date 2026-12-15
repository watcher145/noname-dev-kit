/**
 * 校验规则测试：正反例区分 + 真实扩展代码冒烟。
 */
import { validateCode, RULES, verifyProbes } from "../src/core/validate/index.js";
import { loadKnowledgeBase } from "../src/core/kb/load.js";

let pass = 0;
let fail = 0;
function check(name, cond, detail = "") {
	if (cond) {
		pass++;
		console.log(`OK   ${name}`);
	} else {
		fail++;
		console.log(`FAIL ${name}${detail ? ` —— ${detail}` : ""}`);
	}
}

// 1. 探针自检（核心）
const kb = loadKnowledgeBase();
const probeResult = verifyProbes(kb);
check(`探针全部通过（${probeResult.results.length} 个）`, probeResult.ok, JSON.stringify(probeResult.results.filter((r) => !r.ok)));

// 2. 规则清单
check("规则数 >= 10", RULES.length >= 10, `实际 ${RULES.length}`);
check("每条规则有 meta.id", RULES.every((r) => r.meta?.id));
check("每条规则有 check 函数", RULES.every((r) => typeof r.check === "function"));

// 3. 干净代码不应报错
const CLEAN = `import { lib, game, get, ui, _status } from "noname";

export const skills = {
	xxx: {
		trigger: { player: "damageAfter" },
		async cost(event, trigger, player) {
			event.result = { bool: true, cost_data: { x: 1 } };
		},
		async content(event, trigger, player) {
			const evt = event.getParent("useCard");
			if (evt?.name !== "useCard") return;
			await player.draw();
		},
	},
};
`;
const cleanResult = validateCode(CLEAN, { file: "clean.js" });
check("干净代码零错误", cleanResult.findings.filter((f) => f.severity === "error").length === 0, JSON.stringify(cleanResult.findings));

// 4. 各类违规应被检出
const CASES = [
	{
		name: "全角标点",
		code: `const list = ["a"，"b"];`,
		expectRule: "R-fullwidth",
	},
	{
		name: "button 型 API 当牌用",
		code: `async function f(target, p) { await target.choosePlayerCard(p, "he", true).set("ai", (card) => get.value(card)).forResult(); }`,
		expectRule: "R-ai-param-type",
	},
	{
		name: "card 型 API 用 .link",
		code: `async function f(player) { await player.chooseCard("he", true).set("ai", (button) => get.value(button.link)).forResult(); }`,
		expectRule: "R-ai-param-type",
	},
	{
		name: "chooseTarget 用 .link",
		code: `async function f(player) { await player.chooseTarget("选", (c, p, t) => t != p).set("ai", (button) => -get.attitude(player, button.link)).forResult(); }`,
		expectRule: "R-ai-param-type",
	},
	{
		name: "ai2 无防御",
		code: `const s = { ai2: function(target) { return 0.5 * Math.sqrt(Math.min(3, target.countCards("h"))); } };`,
		expectRule: "R-ai2-guard",
	},
	{
		name: "印牌 backup 缺 filterOk",
		code: `const s = { backup(links) { return { viewAs: { name: "sha", isCard: true }, filterCard: () => false, selectCard: -1 }; } };`,
		expectRule: "R-backup-filterok",
	},
	{
		name: "getParent 真值陷阱",
		code: `function f(event) { const evt = event.getParent("useCard"); if (!evt) return; console.log(evt); }`,
		expectRule: "R-getparent-truthy",
	},
	{
		name: "filter 用 event.name 判时机",
		code: `const s = { filter(event, player) { if (event.name === "dieAfter") return true; return false; }, content() {} };`,
		expectRule: "R-filter-triggername",
	},
	{
		name: "cost 自定义字段未装 cost_data",
		code: `const s = { async cost(event, trigger, player) { event.result = { bool: true, myData: 1 }; }, async content(event) { console.log(event.result.myData); } };`,
		expectRule: "R-cost-passthrough",
	},
	{
		name: "ESM 缺 import",
		code: `export const skills = { xxx: { content() { game.log(player, "x"); } } };`,
		expectRule: "R-esm-import",
	},
	{
		name: "触发技 content 手动 logSkill",
		code: `const s = { trigger: { player: "damageAfter" }, async content(event, trigger, player) { player.logSkill("xxx"); await player.draw(); } };`,
		expectRule: "R-trigger-logskill",
	},
];

for (const testCase of CASES) {
	const result = validateCode(testCase.code, { file: "case.js" });
	const hit = result.findings.some((f) => f.rule === testCase.expectRule);
	check(`检出：${testCase.name}`, hit, `实际规则：${[...new Set(result.findings.map((f) => f.rule))].join(",") || "无"}`);
}

// 5. 规则自身崩溃检测
const crashResult = validateCode("this is not valid javascript {{{", { file: "bad.js" });
check("非法代码不导致规则崩溃", crashResult.findings.every((f) => f.kind !== "rule-crashed"), JSON.stringify(crashResult.findings.filter((f) => f.kind === "rule-crashed")));

console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exit(1);
