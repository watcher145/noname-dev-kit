/**
 * DSH 插件测试：apply 注册 + 守卫收窄逻辑。
 */
import { apply, name } from "../src/adapters/dsh/index.js";

let pass = 0;
let fail = 0;
function check(label, cond, detail = "") {
	if (cond) {
		pass++;
		console.log(`OK   ${label}`);
	} else {
		fail++;
		console.log(`FAIL ${label}${detail ? ` —— ${detail}` : ""}`);
	}
}

check("插件 name 正确", name === "noname-dev-kit");

const registered = [];
const guards = [];
const ctx = { tools: { register: (t) => registered.push(t), guard: (g) => guards.push(g) } };
apply(ctx, {});
check("注册 13 个工具", registered.length === 13, `实际 ${registered.length}`);
check("注册 1 个守卫", guards.length === 1);
check("工具都有 name/description/parameters/execute", registered.every((t) => t.name && t.description && t.parameters && typeof t.execute === "function"));
check("工具都有 output.render", registered.every((t) => typeof t.output?.render === "function"));
check("kb_start 描述含触发指引", registered.find((t) => t.name === "noname_kb_start")?.description.includes("必须最先调用"));

// 守卫逻辑
const guard = guards[0];
const mkExec = (toolName, args) => ({ name: toolName, arguments: args, agent: { session: { header: { cwd: process.cwd() } } } });

// 非守卫工具 → 放行
check("非写工具放行", guard(mkExec("read", { file_path: "x.js" })) === undefined);

// 守卫关闭 → 放行
const prevEnv = process.env.NONAME_KIT_GUARD;
process.env.NONAME_KIT_GUARD = "off";
check("NONAME_KIT_GUARD=off 时放行", guard(mkExec("write", { file_path: "x.js" })) === undefined);
if (prevEnv === undefined) delete process.env.NONAME_KIT_GUARD;
else process.env.NONAME_KIT_GUARD = prevEnv;

// 工具可执行
const startTool = registered.find((t) => t.name === "noname_kb_start");
const startResult = await startTool.execute({});
check("kb_start 可执行", startResult.ok === true || startResult.knowledge?.pitfalls > 0, JSON.stringify(startResult).slice(0, 200));
check("kb_start 返回 gameDirSource", typeof startResult.gameDirSource === "string");

const triageTool = registered.find((t) => t.name === "noname_triage");
const triageResult = await triageTool.execute({ text: "TypeError: Cannot read properties of undefined (reading '_modValue')" });
check("triage 可执行且命中", (triageResult.hits || []).length > 0);

const validateTool = registered.find((t) => t.name === "noname_validate");
const validateResult = await validateTool.execute({ code: 'const list = ["a"，"b"];' });
check("validate 可执行且报错", validateResult.ok === false && validateResult.errors.length > 0);

const scaffoldTool = registered.find((t) => t.name === "noname_scaffold");
const scaffoldResult = await scaffoldTool.execute({ kind: "skill", idPrefix: "test_", id: "demo" });
check("scaffold 可执行", scaffoldResult.ok === true && Object.keys(scaffoldResult.files || {}).length > 0);

console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exit(1);
