/**
 * P0 验收：triage 必须命中本会话真实报错对应的坑。
 *
 * 这不是单元测试，是「知识库是否真的有用」的端到端验收。
 * 每个用例来自 2026-12 会话里真实发生的崩溃/故障。
 */
import { triage } from "../src/core/kb/triage.js";

const CASES = [
	{
		name: "choosePlayerCard ai 参数当牌用",
		input: "TypeError: Cannot read properties of undefined (reading '_modValue')\n  at Get.value (noname/get/index.js:6360:14)\n  event.name: choosePlayerCard\n  at qunsai.js:2210",
		expect: ["P-ai-param-button"],
	},
	{
		name: "chooseCard ai 参数当 button 用",
		input: "TypeError: Cannot read properties of undefined (reading '_modValue')\n  at Get.value (noname/get/index.js:6360:14)\n  event.name: chooseCard\n  event.parent.name: xiaobai_kanwu",
		expect: ["P-ai-param-card"],
	},
	{
		name: "ai2 无参调用",
		input: "TypeError: Cannot read properties of undefined (reading 'countCards')\n  at ai2 (StepCompiler.js:80:22)\n  at Basic.chooseTarget (noname/ai/basic.js:196:16)\n  event.name: chooseCardTarget",
		expect: ["P-ai2-noarg"],
	},
	{
		name: "印杀无确认按钮",
		input: "绘骨在印杀时，可以选目标但是没有确认按钮，无法完成使用",
		expect: ["P-backup-filterok"],
	},
	{
		name: "mod 放行失效",
		input: "回澜的无中放宽写了却放不开，玩家选不出目标",
		expect: ["P-mod-undefined"],
	},
	{
		name: "textbutton 崩溃",
		input: "点技能四选一直接崩 str.startsWith is not a function",
		expect: ["P-textbutton-order"],
	},
	{
		name: "触发技多时机不触发",
		input: "钟歇的 dieAfter 和 phaseAfter 两个分支全废，觉醒技从不触发",
		expect: ["P-filter-triggername"],
	},
	{
		name: "限定技双动画",
		input: "劫行发动时限定技动画播两次，发动日志两条",
		expect: ["P-trigger-auto-logskill"],
	},
	{
		name: "弃牌名单记错人",
		input: "披云把弃牌名单记反了，A 拆 B 的牌却记了 B",
		expect: ["P-discarder-vs-player"],
	},
	{
		name: "toself 牌被排除",
		input: "弃置牌里有洞烛先机（普通锦囊），但什么都没让我做，canUse 判不可用",
		expect: ["P-toself-metadata"],
	},
];

let pass = 0;
let fail = 0;
for (const testCase of CASES) {
	const result = triage(testCase.input, { top: 5 });
	const hitIds = result.hits.map((h) => h.id);
	const ok = testCase.expect.every((id) => hitIds.includes(id));
	const rank = testCase.expect.map((id) => hitIds.indexOf(id) + 1 || "-");
	if (ok) {
		pass++;
		console.log(`OK   ${testCase.name}  (排名 ${rank.join(",")})`);
	} else {
		fail++;
		console.log(`FAIL ${testCase.name}`);
		console.log(`     期望: ${testCase.expect.join(", ")}`);
		console.log(`     实际: ${hitIds.join(", ") || "(无命中)"}`);
		for (const h of result.hits.slice(0, 3)) console.log(`       ${h.id} ${h.score} — ${h.reasons.join("; ")}`);
	}
}

console.log(`\n${pass}/${CASES.length} 通过`);
if (fail) process.exit(1);
