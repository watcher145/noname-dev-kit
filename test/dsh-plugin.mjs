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
check("注册 17 个工具", registered.length === 17, `实际 ${registered.length}`);
check("注册 1 个守卫", guards.length === 1);
check("工具都有 name/description/parameters/execute", registered.every((t) => t.name && t.description && t.parameters && typeof t.execute === "function"));
check("工具都有 output.render", registered.every((t) => typeof t.output?.render === "function"));
check("kb_start 描述含触发指引", registered.find((t) => t.name === "noname_kb_start")?.description.includes("必须最先调用"));

// 守卫逻辑
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmpRoot = mkdtempSync(join(tmpdir(), "noname-kit-guard-test-"));
const tmpExt = join(tmpRoot, "extension", "demo");
mkdirSync(tmpExt, { recursive: true });
mkdirSync(join(tmpRoot, "noname"), { recursive: true });
const anchoredFile = join(tmpExt, "skill.js");
const plainFile = join(tmpExt, "helpers.js");
writeFileSync(anchoredFile, "//#noname-kit-begin skill:demo\n\tdemo: {},\n//#noname-kit-end skill:demo\n");
writeFileSync(plainFile, "export const x = 1;\n");

const guards2 = [];
const reg2 = [];
apply({ tools: { register: (t) => reg2.push(t), guard: (g) => guards2.push(g) } }, { gameDir: tmpRoot });
const guard = guards2[0];
const mkExec = (toolName, args, extra = {}) => ({ name: toolName, arguments: args, agent: { session: { header: { cwd: tmpRoot } }, ...extra } });

// 非守卫工具 → 放行
check("非写工具放行", guard(mkExec("read", { file_path: anchoredFile })) === undefined);
// 无锚点文件 → 放行
check("无锚点文件放行", guard(mkExec("write", { file_path: plainFile })) === undefined);
// 带锚点文件走 write → 拦截
check("带锚点文件 write 被拦截", typeof guard(mkExec("write", { file_path: anchoredFile })) === "string");
// 带锚点文件走 pwsh 只读 → 放行
check("带锚点文件 pwsh 只读放行", guard(mkExec("pwsh", { command: `node --check "${anchoredFile}"` })) === undefined);
check("带锚点文件 pwsh node -e 比较符不误判重定向", guard(mkExec("pwsh", { command: `node -e "if (1 > 0) console.log('${anchoredFile.replace(/\\/g, "/")}')"` })) === undefined);
// 带锚点文件走 pwsh 重定向写 → 拦截
check("带锚点文件 pwsh 重定向被拦截", typeof guard(mkExec("pwsh", { command: `echo hi > "${anchoredFile}"` })) === "string");
// 工具不可见时 → 不死锁，放行
check("无 noname_block_write 工具时放行", guard(mkExec("write", { file_path: anchoredFile }, { tools: ["read", "write", "pwsh"] })) === undefined);

// 守卫运行时关闭 → 放行（实测带锚点文件）
const prevEnv = process.env.NONAME_KIT_GUARD;
process.env.NONAME_KIT_GUARD = "off";
check("NONAME_KIT_GUARD=off 运行时放行带锚点文件", guard(mkExec("write", { file_path: anchoredFile })) === undefined);
if (prevEnv === undefined) delete process.env.NONAME_KIT_GUARD;
else process.env.NONAME_KIT_GUARD = prevEnv;

rmSync(tmpRoot, { recursive: true, force: true });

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
