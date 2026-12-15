/**
 * MCP server 冒烟测试：走一遍 initialize → tools/list → tools/call。
 */
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, "..", "src", "adapters", "mcp", "server.mjs");
const GAME_DIR = process.env.NONAME_DIR || "G:/game/noname/resources/app";

const child = spawn(process.execPath, [SERVER, "--game-dir", GAME_DIR], { stdio: ["pipe", "pipe", "pipe"] });

let buffer = "";
const responses = [];
child.stdout.on("data", (chunk) => {
	buffer += chunk.toString();
	let idx;
	while ((idx = buffer.indexOf("\n")) >= 0) {
		const line = buffer.slice(0, idx).trim();
		buffer = buffer.slice(idx + 1);
		if (line) responses.push(JSON.parse(line));
	}
});
child.stderr.on("data", (chunk) => process.stderr.write(chunk));

function send(msg) {
	child.stdin.write(`${JSON.stringify(msg)}\n`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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

send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
await wait(400);
send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
await wait(400);
send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "noname_kb_start", arguments: {} } });
await wait(600);
send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "noname_triage", arguments: { text: "TypeError: Cannot read properties of undefined (reading '_modValue') at Get.value" } } });
await wait(600);
send({ jsonrpc: "2.0", id: 5, method: "resources/list" });
await wait(400);
send({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "noname_kb_probes", arguments: {} } });
await wait(800);

const byId = new Map(responses.map((r) => [r.id, r]));

const init = byId.get(1);
check("initialize 返回 result", Boolean(init?.result), JSON.stringify(init?.error));
check("protocolVersion 正确", init?.result?.protocolVersion === "2024-11-05");
check("serverInfo 正确", init?.result?.serverInfo?.name === "noname-dev-kit");

const list = byId.get(2);
const tools = list?.result?.tools || [];
check("tools/list 返回工具", tools.length >= 12, `实际 ${tools.length}`);
check("含 noname_kb_start", tools.some((t) => t.name === "noname_kb_start"));
check("含 noname_triage", tools.some((t) => t.name === "noname_triage"));
check("含 noname_block_write", tools.some((t) => t.name === "noname_block_write"));
check("工具描述含触发指引", tools.find((t) => t.name === "noname_kb_start")?.description?.includes("必须最先调用"));

const start = byId.get(3);
const startPayload = JSON.parse(start?.result?.content?.[0]?.text || "{}");
check("kb_start 返回路由表", Array.isArray(startPayload.symptomRoutes) && startPayload.symptomRoutes.length > 0);
check("kb_start 返回铁律", Array.isArray(startPayload.rules) && startPayload.rules.length >= 5);
check("kb_start 返回知识库概况", startPayload.knowledge?.pitfalls > 0);
check("kb_start ok", startPayload.ok === true);

const triage = byId.get(4);
const triagePayload = JSON.parse(triage?.result?.content?.[0]?.text || "{}");
check("triage 返回命中", (triagePayload.hits || []).length > 0);
check("triage 命中 ai-param-button", triagePayload.hits?.some((h) => h.id === "P-ai-param-button"), JSON.stringify(triagePayload.hits?.map((h) => h.id)));

const res = byId.get(5);
check("resources/list 返回资源", (res?.result?.resources || []).length >= 2);

const probes = byId.get(6);
const probePayload = JSON.parse(probes?.result?.content?.[0]?.text || "{}");
check("probes 全部通过", probePayload.ok === true, JSON.stringify(probePayload.results?.filter((r) => !r.ok)));

child.kill();
console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exit(1);
process.exit(0);
