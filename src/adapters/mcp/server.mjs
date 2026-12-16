/**
 * MCP Server（stdio / JSON-RPC 2.0）。
 *
 * 跨 agent 的最大公约数：Claude Code / zcode / qcoder / Cursor / DSH 都支持 MCP。
 * 核心逻辑全在 src/core/ops.js，这里只做协议适配。
 *
 * 启动：
 *   node src/adapters/mcp/server.mjs [--game-dir DIR]
 *
 * 客户端配置：
 *   { "mcpServers": { "noname-dev-kit": { "command": "node",
 *       "args": ["<pkg>/src/adapters/mcp/server.mjs", "--game-dir", "G:/game/noname/resources/app"] } } }
 */
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as ops from "../../core/ops.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = join(HERE, "..", "..", "..");

const argv = process.argv.slice(2);
const flagIndex = argv.indexOf("--game-dir");
const GAME_DIR = flagIndex >= 0 ? argv[flagIndex + 1] : process.env.NONAME_DIR || null;

const PROTOCOL_VERSION = "2024-11-05";

/** 工具清单：描述里写死触发条件，让模型知道「什么时候必须先调 kb_start」。 */
const TOOLS = [
	{
		name: "noname_kb_start",
		description:
			"【无名杀任务入口，必须最先调用】涉及无名杀(Noname)的技能/武将/卡牌/扩展/模式/机制的**任何**任务（写新技能、修 bug、改技能、建扩展、做玩法）开始时，先调用本工具。它返回症状路由表、引擎版本、知识库概况与工作铁律。不调用就写代码会踩已知的引擎契约坑。",
		inputSchema: { type: "object", properties: {}, required: [] },
		handler: () => ops.kbStart({ gameDir: GAME_DIR }),
	},
	{
		name: "noname_triage",
		description:
			"【报错分诊】把无名杀的报错文本或故障现象映射到最可能的坑，返回 Top-N 坑（含根因、修复代码、引擎证据、正反例）。遇到 TypeError/ReferenceError、技能不触发、界面异常、行为不符预期时**先调这个**，不要自己猜根因。",
		inputSchema: {
			type: "object",
			properties: {
				text: { type: "string", description: "报错文本（堆栈）或故障现象描述" },
				top: { type: "integer", description: "返回条数，默认 5" },
			},
			required: ["text"],
		},
		handler: (args) => ops.kbTriage(args.text, { top: args.top, gameDir: GAME_DIR }),
	},
	{
		name: "noname_kb_search",
		description: "按关键词检索知识库的坑与规则（不限定症状）。用于「我想了解某个机制有哪些坑」。",
		inputSchema: {
			type: "object",
			properties: { query: { type: "string" }, top: { type: "integer" } },
			required: ["query"],
		},
		handler: (args) => ops.kbSearch(args.query, { top: args.top }),
	},
	{
		name: "noname_kb_get",
		description: "按 ID 取知识库条目的完整内容（含探针与引擎证据）。ID 形如 P-ai-param-button。",
		inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
		handler: (args) => ops.kbGet(args.id),
	},
	{
		name: "noname_kb_add",
		description:
			"新增一条坑到知识库。**强制要求**：symptoms 必填（triage 靠它命中）；有 detector 时必须带 probe（bad+good 正反例）。ID 形如 P-xxx，永不复用。",
		inputSchema: {
			type: "object",
			properties: { entry: { type: "object", description: "完整的坑条目" }, file: { type: "string", description: "写入的 jsonl 文件名，默认 custom.jsonl" } },
			required: ["entry"],
		},
		handler: (args) => ops.kbAdd(args.entry, { file: args.file }),
	},
	{
		name: "noname_kb_verify",
		description: "校验知识库与当前引擎源码的一致性（引擎升级后知识是否过期）。",
		inputSchema: { type: "object", properties: {}, required: [] },
		handler: () => ops.kbVerify({ gameDir: GAME_DIR }),
	},
	{
		name: "noname_kb_probes",
		description: "探针自检：验证每条机器检查规则能区分正反例。任何一条不通过说明该规则不可靠。",
		inputSchema: { type: "object", properties: {}, required: [] },
		handler: () => ops.kbProbes(),
	},
	{
		name: "noname_search_reference",
		description: "在原生 character/、扩展 extension/ 与卡牌 card/ 中按描述、模糊同义词或 ID 检索参考实现与源码片段。写新技能或改变卡牌流程前先调用。",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "完整技能描述、模糊关键词、机制或技能/卡牌 ID" },
				scope: { type: "string", enum: ["all", "native", "extension", "card"], description: "检索范围，默认 all" },
				byId: { type: "boolean", description: "是否按技能/卡牌 ID 精确查找" },
				top: { type: "integer", description: "返回条数，默认 5" },
			},
			required: ["query"],
		},
		handler: (args) => ops.searchReference(args.query, { gameDir: GAME_DIR, scope: args.scope, byId: args.byId, top: args.top }),
	},
	{
		name: "noname_validate",
		description:
			"静态校验一段代码或一个文件/目录。支持传 block（如 skill:threed_fujiang）只校验指定区块，避免大文件存量噪音。",
		inputSchema: {
			type: "object",
			properties: {
				code: { type: "string", description: "代码字符串（与 path 二选一）" },
				path: { type: "string", description: "文件或目录路径（与 code 二选一）" },
				block: { type: "string", description: "可选，指定只校验单个区块（如 skill:threed_fujiang）" },
			},
		},
		handler: (args) => (args.code ? ops.validate(args.code, { file: args.path || "input" }) : ops.validatePath(args.path, { block: args.block })),
	},
	{
		name: "noname_block_list",
		description: "列出文件里的锚点区块（//#noname-kit-begin kind:id）。改大文件前先看有哪些区块。",
		inputSchema: { type: "object", properties: { file: { type: "string" } }, required: ["file"] },
		handler: (args) => ops.blockRead(args.file, null),
	},
	{
		name: "noname_block_read",
		description: "只读一个锚点区块（不读整个文件）。block 形如 skill:threed_fenyie。改技能前必读当前真实代码，不凭对话记忆。",
		inputSchema: {
			type: "object",
			properties: { file: { type: "string" }, block: { type: "string", description: "kind:id，如 skill:xxx" } },
			required: ["file", "block"],
		},
		handler: (args) => ops.blockRead(args.file, args.block),
	},
	{
		name: "noname_block_write",
		description:
			"写入锚点区块（自动备份 + 静态校验 + 保真检查 + 防丢 ID）。blocks 是 [{kind,id,code}] 数组。只替换这些区块，其余原文不动。校验/保真/防丢 ID 任一不过即拒写。",
		inputSchema: {
			type: "object",
			properties: {
				file: { type: "string" },
				blocks: { type: "array", items: { type: "object", properties: { kind: { type: "string" }, id: { type: "string" }, code: { type: "string" } }, required: ["kind", "id", "code"] } },
				declaredDeletes: { type: "array", items: { type: "string" }, description: "明确要删除的 ID（否则防丢 ID 会拒写）" },
			},
			required: ["file", "blocks"],
		},
		handler: (args) => ops.blockWrite(args.file, args.blocks, { declaredDeletes: args.declaredDeletes || [] }),
	},
	{
		name: "noname_block_rollback",
		description: "将文件回滚到最近一次 noname_block_write 自动备份的版本（回滚前会另存当前状态）。",
		inputSchema: {
			type: "object",
			properties: {
				file: { type: "string" },
				backupFile: { type: "string", description: "可选，指定要恢复的备份文件名" },
			},
			required: ["file"],
		},
		handler: (args) => ops.blockRollback(args.file, { backupFile: args.backupFile }),
	},
	{
		name: "noname_scaffold",
		description: "生成骨架：extension（新扩展包）/ character（武将五件套）/ skill（单个技能）/ card（卡牌）/ mode（玩法模式）/ mechanic（自定义机制）。",
		inputSchema: {
			type: "object",
			properties: {
				kind: { type: "string", enum: ["extension", "character", "skill", "card", "mode", "mechanic"] },
				name: { type: "string" },
				idPrefix: { type: "string", description: "内部 ID 前缀，如 threed_" },
				style: { type: "string", enum: ["module", "classic"] },
				id: { type: "string" },
				title: { type: "string" },
				desc: { type: "string" },
				type: { type: "string" },
				subtype: { type: "string" },
				fullimage: { type: "boolean" },
				destroy: { type: "string" },
				sex: { type: "string" },
				group: { type: "string" },
				hp: { type: "integer" },
				skills: { type: "array", items: { type: "string" } },
				designer: { type: "string" },
				pack: { type: "string" },
			},
			required: ["kind"],
		},
		handler: (args) => ops.scaffold(args.kind, args),
	},
	{
		name: "noname_design_skill",
		description: "技能/卡牌一站式设计编排（L0-A位图交集 + 原生参考 + AI/呈现规范 + 关联陷阱 + L0-B扩展模糊对比与质量评级/自定义UI/制卡/改卡蓝图）。写新技能/新卡或复杂重构前调用。",
		inputSchema: {
			type: "object",
			properties: {
				description: { type: "string", description: "技能或卡牌的完整中文描述" },
				mode: { type: "string", enum: ["create", "modify"] },
				preferExt: { type: "string", description: "优先加权的当前开发扩展名" },
				top: { type: "integer" },
			},
			required: ["description"],
		},
		handler: (args) => ops.designSkill(args.description, { gameDir: GAME_DIR, mode: args.mode || "create", preferExt: args.preferExt, top: args.top || 6 }),
	},
	{
		name: "noname_engine_lookup",
		description: "底层引擎源码 AST 直查（查 noname/library/element/content.js、player.js 等的事件属性写入、方法签名与精确行号切片）。",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "方法或事件名，支持前缀 content:useCard / player:damage / get:itemtype / game:cardsGotoPile" },
				top: { type: "integer" },
				maxLines: { type: "integer" },
			},
			required: ["query"],
		},
		handler: (args) => ops.engineLookup(args.query, { gameDir: GAME_DIR, top: args.top || 5, maxLines: args.maxLines || 45 }),
	},
	{
		name: "noname_ext_list",
		description: "列出游戏目录下的扩展包。",
		inputSchema: { type: "object", properties: {}, required: [] },
		handler: () => ops.listExtensions(GAME_DIR),
	},
];

const RESOURCES = [
	{
		uri: "noname://skill",
		name: "无名杀开发规范",
		mimeType: "text/markdown",
		description: "写给模型的操作手册：什么时候用本套件、七条铁律、典型会话",
		read: () => readFileSync(join(PKG_ROOT, "SKILL.md"), "utf8"),
	},
	{
		uri: "noname://symptoms",
		name: "症状路由表",
		mimeType: "application/json",
		description: "症状关键词 → 坑 ID 的路由表",
		read: () => JSON.stringify(ops.kbStart({ gameDir: GAME_DIR }).symptomRoutes, null, 2),
	},
];

function send(message) {
	process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handleRequest(msg) {
	const { id, method, params } = msg;
	try {
		if (method === "initialize") {
			return {
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: PROTOCOL_VERSION,
					capabilities: { tools: {}, resources: {} },
					serverInfo: { name: "noname-dev-kit", version: "0.1.0" },
				},
			};
		}
		if (method === "tools/list") {
			return { jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ handler, ...rest }) => rest) } };
		}
		if (method === "tools/call") {
			const tool = TOOLS.find((t) => t.name === params?.name);
			if (!tool) return { jsonrpc: "2.0", id, error: { code: -32602, message: `未知工具：${params?.name}` } };
			const value = tool.handler(params.arguments || {});
			return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(value, null, 2) }], isError: value?.ok === false } };
		}
		if (method === "resources/list") {
			return { jsonrpc: "2.0", id, result: { resources: RESOURCES.map(({ read, ...rest }) => rest) } };
		}
		if (method === "resources/read") {
			const res = RESOURCES.find((r) => r.uri === params?.uri);
			if (!res) return { jsonrpc: "2.0", id, error: { code: -32602, message: `未知资源：${params?.uri}` } };
			return { jsonrpc: "2.0", id, result: { contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.read() }] } };
		}
		if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
		if (id === undefined) return null; // notification
		return { jsonrpc: "2.0", id, error: { code: -32601, message: `未实现的方法：${method}` } };
	} catch (error) {
		return { jsonrpc: "2.0", id, error: { code: -32603, message: error.message } };
	}
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
	const trimmed = line.trim();
	if (!trimmed) return;
	let msg;
	try {
		msg = JSON.parse(trimmed);
	} catch {
		send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON 解析失败" } });
		return;
	}
	const response = handleRequest(msg);
	if (response) send(response);
});

process.stderr.write(`[noname-dev-kit] MCP server 就绪（gameDir=${GAME_DIR || "未配置"}，工具 ${TOOLS.length} 个）\n`);
