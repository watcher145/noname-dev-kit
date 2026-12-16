/**
 * DSH 插件：把核心能力注册成 DSH 工具 + 收窄守卫 + 预设。
 *
 * 相比 MCP，DSH 能多做三件事：
 *   1. 守卫（ctx.tools.guard）—— 拦截通用写工具对**已带锚点**文件的改写
 *   2. Persona 预设 —— 注入角色前缀与常驻工具
 *   3. Instruction hint —— 每轮发言后追加提醒
 *
 * ⚠️ 守卫**只拦已带锚点的文件**（Gemini 评审建议）：
 *   扩展里大量关键代码不是技能区块 —— helpers.js / package.js / precontent.js /
 *   dynamicTranslate.js / 文件顶部的 import / 尾部的 lib.xxx 挂载。
 *   一刀切拦整个 extension/ 会逼着模型频繁关守卫，反而更危险。
 *   所以：有锚点 → 必须走 noname_block_write（享受备份/保真/防丢ID）；
 *        无锚点 → 放行普通写工具。
 */
import { join, resolve, isAbsolute, normalize } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import * as ops from "../../core/ops.js";
import { resolveGameDir } from "./detect.js";

export const name = "noname-dev-kit";
export const inject = ["tools"];

/**
 * 不导出 schemastery Config schema：
 * 以 link: 安装时插件从真实路径解析不到 @deepseek-ai/schemastery，
 * 导出非法的 Config 可能让宿主加载失败。
 * 改为「零配置也能用」：config → env → 设置文件 → cwd 上溯 → 自动探测。
 */

/** 会被守卫检查的通用写工具。 */
const GUARDED_TOOLS = new Set([
	"write", "tool:write", "edit", "tool:edit", "apply_patch", "tool:apply_patch",
	"bash", "tool:bash", "pwsh", "tool:pwsh", "str_replace_editor", "tool:str_replace_editor",
]);

/** 取工具参数里的目标路径（不同写工具叫法不同）。 */
function pathArgOf(exec) {
	const args = exec.arguments ?? {};
	if (typeof args.file_path === "string") return args.file_path;
	if (typeof args.path === "string") return args.path;
	return null;
}

/** 路径归一化（统一分隔符、折叠 ..、小写）。 */
function normalizePath(p, baseDir) {
	if (!p) return null;
	const raw = String(p).trim().replace(/^["']|["']$/g, "").replace(/\//g, "\\");
	const full = isAbsolute(raw) ? raw : resolve(baseDir || process.cwd(), raw);
	return normalize(full).toLowerCase();
}

/** 目标文件是否在 extension/ 下且已带锚点。 */
function isAnchoredExtensionFile(candidate, extRoot, baseDirs) {
	const bases = baseDirs.length ? baseDirs : [process.cwd()];
	for (const base of bases) {
		const c = normalizePath(candidate, base);
		const r = normalizePath(extRoot, base);
		if (!c || !r) continue;
		if (c !== r && !c.startsWith(r + "\\")) continue;
		// 在 extension/ 下：检查是否带锚点
		try {
			const abs = isAbsolute(candidate) ? candidate : resolve(base, candidate);
			if (!existsSync(abs)) return false; // 新文件：放行（首次加锚走 block_write）
			const code = readFileSync(abs, "utf8");
			return /\/\/#noname-kit-begin\s+[\w]+:/.test(code);
		} catch {
			return false;
		}
	}
	return false;
}

/** 从 bash/pwsh 命令里粗略提取可能写入的路径（只针对明确的写/重定向形态，不拦只读命令）。 */
function commandTargets(command) {
	const out = [];
	const re = /(?:(?:^|[;\s|&])(?:tee|mv|cp|rm|del|ri|Remove-Item|Move-Item|Copy-Item|Set-Content|Add-Content|Out-File)\s+(?:-[a-zA-Z]+\s+)*|(?<![=!<>])>>?\s*)("([^"]+)"|'([^']+)'|([^\s;|&<>()]+))/gi;
	let m;
	while ((m = re.exec(command))) {
		const target = m[2] || m[3] || m[4];
		if (target && !target.startsWith("-")) out.push(target);
	}
	return out;
}

/** 当前执行上下文中 noname_block_write 是否可用（避免“工具不可见却被守卫死锁”）。 */
function hasBlockWriteTool(ctx, exec) {
	if (typeof ctx.tools?.get === "function" && !ctx.tools.get("noname_block_write")) {
		return false;
	}
	const agentTools = exec?.agent?.tools;
	if (Array.isArray(agentTools)) {
		return agentTools.some((t) => (typeof t === "string" ? t : t?.name) === "noname_block_write");
	}
	if (agentTools instanceof Set || agentTools instanceof Map) {
		return agentTools.has("noname_block_write");
	}
	return true;
}

export function apply(ctx, config) {
	const resolved = resolveGameDir(config?.gameDir);
	const gameDir = resolved.gameDir || "";
	const extRoot = gameDir ? join(resolve(gameDir), "extension") : null;

	const tool = (name2, description, inputSchema, handler) =>
		ctx.tools.register({
			name: name2,
			description,
			parameters: inputSchema,
			output: {
				schema: { type: "object", additionalProperties: true },
				render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
			},
			isConcurrencySafe: () => true,
			async execute(args) {
				return handler(args || {});
			},
		});

	tool(
		"noname_kb_start",
		"【无名杀任务入口，必须最先调用】涉及无名杀(Noname)技能/武将/卡牌/扩展/模式/机制的**任何**任务开始时先调用。返回症状路由表、引擎版本、知识库概况与工作铁律。",
		{ type: "object", properties: {}, required: [] },
		() => ({ ...ops.kbStart({ gameDir }), gameDirSource: resolved.source, gameDirCandidates: resolved.candidates })
	);

	tool(
		"noname_triage",
		"【报错分诊】把无名杀报错文本或故障现象映射到最可能的坑，返回 Top-N（含根因、修复代码、引擎证据、正反例）。遇到报错**先调这个**，不要自己猜根因。",
		{ type: "object", properties: { text: { type: "string" }, top: { type: "integer" } }, required: ["text"] },
		(args) => ops.kbTriage(args.text, { top: args.top, gameDir })
	);

	tool(
		"noname_kb_search",
		"按关键词检索知识库的坑与规则。",
		{ type: "object", properties: { query: { type: "string" }, top: { type: "integer" } }, required: ["query"] },
		(args) => ops.kbSearch(args.query, { top: args.top })
	);

	tool(
		"noname_kb_get",
		"按 ID 取知识库条目完整内容（ID 形如 P-ai-param-button）。",
		{ type: "object", properties: { id: { type: "string" } }, required: ["id"] },
		(args) => ops.kbGet(args.id)
	);

	tool(
		"noname_kb_add",
		"新增一条坑。**强制**：symptoms 必填；有 detector 时必须带 probe（bad+good）。ID 形如 P-xxx，永不复用。",
		{ type: "object", properties: { entry: { type: "object" }, file: { type: "string" } }, required: ["entry"] },
		(args) => ops.kbAdd(args.entry, { file: args.file })
	);

	tool("noname_kb_verify", "校验知识库与当前引擎源码的一致性（引擎升级后知识是否过期）。", { type: "object", properties: {}, required: [] }, () => ops.kbVerify({ gameDir }));

	tool("noname_kb_probes", "探针自检：验证每条机器检查规则能区分正反例。", { type: "object", properties: {}, required: [] }, () => ops.kbProbes());

	tool(
		"noname_search_reference",
		"在原生 character/、扩展 extension/ 与卡牌 card/ 中按描述、模糊同义词或 ID 检索参考实现与源码片段。",
		{ type: "object", properties: { query: { type: "string" }, scope: { type: "string", enum: ["all", "native", "extension", "card"] }, byId: { type: "boolean" }, top: { type: "integer" } }, required: ["query"] },
		(args) => ops.searchReference(args.query, { gameDir, scope: args.scope, byId: args.byId, top: args.top })
	);

	tool(
		"noname_validate",
		"静态校验代码字符串或文件/目录。支持 block（如 skill:threed_fujiang）仅校验单区块，避免存量噪音。",
		{ type: "object", properties: { code: { type: "string" }, path: { type: "string" }, block: { type: "string" } } },
		(args) => (args.code ? ops.validate(args.code, { file: args.path || "input" }) : ops.validatePath(args.path, { block: args.block }))
	);

	tool("noname_block_list", "列出文件里的锚点区块。", { type: "object", properties: { file: { type: "string" } }, required: ["file"] }, (args) => ops.blockRead(args.file, null));

	tool(
		"noname_block_read",
		"只读一个锚点区块（不读整个文件）。block 形如 skill:threed_fenyie。改技能前必读当前真实代码。",
		{ type: "object", properties: { file: { type: "string" }, block: { type: "string" } }, required: ["file", "block"] },
		(args) => ops.blockRead(args.file, args.block)
	);

	tool(
		"noname_block_write",
		"写入锚点区块（自动备份 + 静态校验 + 保真检查 + 防丢 ID）。任一不过即拒写。",
		{
			type: "object",
			properties: {
				file: { type: "string" },
				blocks: { type: "array", items: { type: "object", properties: { kind: { type: "string" }, id: { type: "string" }, code: { type: "string" } }, required: ["kind", "id", "code"] } },
				declaredDeletes: { type: "array", items: { type: "string" } },
			},
			required: ["file", "blocks"],
		},
		(args) => ops.blockWrite(args.file, args.blocks, { declaredDeletes: args.declaredDeletes || [] })
	);

	tool(
		"noname_block_rollback",
		"将文件回滚到最近一次自动备份的版本（恢复前会另存当前状态）。",
		{ type: "object", properties: { file: { type: "string" }, backupFile: { type: "string" } }, required: ["file"] },
		(args) => ops.blockRollback(args.file, { backupFile: args.backupFile })
	);

	tool(
		"noname_scaffold",
		"生成骨架：extension / character / skill / card / mode / mechanic。",
		{
			type: "object",
			properties: { kind: { type: "string", enum: ["extension", "character", "skill", "card", "mode", "mechanic"] }, name: { type: "string" }, idPrefix: { type: "string" }, style: { type: "string", enum: ["module", "classic"] }, id: { type: "string" }, title: { type: "string" }, desc: { type: "string" }, type: { type: "string" }, subtype: { type: "string" }, fullimage: { type: "boolean" }, destroy: { type: "string" }, sex: { type: "string" }, group: { type: "string" }, hp: { type: "integer" }, skills: { type: "array", items: { type: "string" } }, designer: { type: "string" }, pack: { type: "string" } },
			required: ["kind"],
		},
		(args) => ops.scaffold(args.kind, args)
	);

	tool(
		"noname_design_skill",
		"技能/卡牌一站式设计编排（L0-A位图交集 + 原生参考 + AI/呈现规范 + 关联陷阱 + L0-B扩展质量评级与蓝图）。",
		{ type: "object", properties: { description: { type: "string" }, mode: { type: "string", enum: ["create", "modify"] }, preferExt: { type: "string" }, top: { type: "integer" } }, required: ["description"] },
		(args) => ops.designSkill(args.description, { gameDir, mode: args.mode || "create", preferExt: args.preferExt, top: args.top || 6 })
	);

	tool(
		"noname_engine_lookup",
		"底层引擎源码 AST 直查（content.js / player.js 等的方法签名、写入字段与行号切片）。",
		{ type: "object", properties: { query: { type: "string" }, top: { type: "integer" }, maxLines: { type: "integer" } }, required: ["query"] },
		(args) => ops.engineLookup(args.query, { gameDir, top: args.top || 5, maxLines: args.maxLines || 45 })
	);

	tool("noname_ext_list", "列出游戏目录下的扩展包。", { type: "object", properties: {}, required: [] }, () => ops.listExtensions(gameDir));

	// ── 收窄守卫：只拦「已带锚点」的 extension 文件（运行时查开关 + 工具可见性） ──
	if (typeof ctx.tools?.guard === "function") {
		ctx.tools.guard((exec) => {
			if (config?.guard === false || process.env.NONAME_KIT_GUARD === "off") return undefined;
			if (!extRoot || !GUARDED_TOOLS.has(exec.name)) return undefined;
			if (!hasBlockWriteTool(ctx, exec)) return undefined;

			const baseDirs = [];
			const cwd = exec.agent?.session?.header?.cwd;
			if (typeof cwd === "string" && cwd) baseDirs.push(cwd);
			const workdir = exec.arguments?.workdir;
			if (typeof workdir === "string" && workdir) baseDirs.unshift(workdir);
			if (!baseDirs.length) baseDirs.push(process.cwd());

			const candidates = [];
			const pathArg = pathArgOf(exec);
			if (pathArg) candidates.push(pathArg);
			const command = exec.arguments?.command;
			if (typeof command === "string") candidates.push(...commandTargets(command));
			const patch = exec.arguments?.input || exec.arguments?.patch;
			if (typeof patch === "string") {
				const re = /^\*\*\*\s+(?:Update|Add)\s+File:\s*(.+)$/gm;
				let m;
				while ((m = re.exec(patch))) candidates.push(m[1].trim());
			}

			for (const candidate of candidates) {
				if (isAnchoredExtensionFile(candidate, extRoot, baseDirs)) {
					return [
						`⛔ 写入被拦截：${candidate} 是**已带锚点**的扩展文件。`,
						"请改用 noname_block_write（自动备份 + 静态校验 + 保真检查 + 防丢 ID）。",
						"先 noname_block_read 读当前区块内容，再提交 blocks 数组。",
						"（无锚点的文件如 helpers.js / package.js 不受此限制；紧急时设 NONAME_KIT_GUARD=off 关闭守卫）",
					].join("\n");
				}
			}
			return undefined;
		});
	}
}
