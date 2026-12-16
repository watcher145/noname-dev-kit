#!/usr/bin/env node
/**
 * CLI 入口。
 *
 * 用法：
 *   noname-kit kb start [--game-dir DIR]
 *   noname-kit kb triage "<报错文本>"
 *   noname-kit kb search "<关键词>"
 *   noname-kit kb get <ID>
 *   noname-kit kb add --json '<JSON>'
 *   noname-kit kb verify [--game-dir DIR]
 *   noname-kit kb lock --game-dir DIR
 *   noname-kit kb build
 *   noname-kit kb probes
 *   noname-kit validate <路径>
 *   noname-kit block list <文件>
 *   noname-kit block read <文件> <kind:id>
 *   noname-kit scaffold <kind> [--name X] [--prefix xxx]
 *   noname-kit ext list --game-dir DIR
 */
import { ops } from "./register.js";

const [, , group, action, ...rest] = process.argv;

function parseFlags(args) {
	const flags = {};
	const positional = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg.startsWith("--")) {
			const key = arg.slice(2);
			const next = args[i + 1];
			if (next === undefined || next.startsWith("--")) flags[key] = true;
			else {
				flags[key] = next;
				i++;
			}
		} else positional.push(arg);
	}
	return { flags, positional };
}

function out(value) {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
	if (value && value.ok === false) process.exitCode = 1;
}

const { flags, positional } = parseFlags(rest);
const gameDir = flags["game-dir"] || process.env.NONAME_DIR || null;

const USAGE = `noname-dev-kit CLI

  kb start      [--game-dir DIR]      会话入口：路由表 + 引擎版本 + 扩展概况
  kb triage     "<报错文本>"          分诊：报错 → Top-N 坑（含修复代码）
  kb search     "<关键词>"            检索坑与规则
  kb get        <ID>                  按 ID 取完整条目
  kb add        --json '<JSON>'       新增坑（强制探针）
  kb verify     [--game-dir DIR]      校验知识库与引擎一致性
  kb lock       --game-dir DIR        生成 engine.lock.json
  kb build                            JSONL → Markdown
  kb probes                           探针自检（正反例区分）
  validate     <路径>                 静态校验（文件或目录）
  block list   <文件>                 列出锚点区块
  block read   <文件> <kind:id>       读单个区块
  block write  <文件> --json '<JSON>' 写区块（备份+校验+保真+防丢ID）
  scaffold     <kind> [--name X] [--prefix p]  生成骨架（含 card）
  design       "<描述>"               L0-A位图交集 + AI/呈现 + L0-B扩展/蓝图设计简报
  engine       <query> [--game-dir DIR] 引擎底层源码 AST 直查（如 content:useCard / player:damage）
  ext list     --game-dir DIR         列出扩展包

环境变量 NONAME_DIR 可代替 --game-dir。`;

if (!group || group === "help" || group === "--help") {
	console.log(USAGE);
	process.exit(0);
}

try {
	if (group === "kb") {
		if (action === "start") out(ops.kbStart({ gameDir }));
		else if (action === "triage") out(ops.kbTriage(positional[0] || "", { gameDir, top: Number(flags.top) || 5 }));
		else if (action === "search") out(ops.kbSearch(positional[0] || "", { top: Number(flags.top) || 10 }));
		else if (action === "get") out(ops.kbGet(positional[0] || ""));
		else if (action === "add") {
			if (!flags.json) {
				out({ ok: false, error: "需要 --json '<条目 JSON>'" });
			} else {
				out(ops.kbAdd(JSON.parse(flags.json), { file: flags.file }));
			}
		} else if (action === "verify") out(ops.kbVerify({ gameDir }));
		else if (action === "lock") out(ops.kbLock({ gameDir }));
		else if (action === "build") out(ops.kbBuild({ outDir: flags.out }));
		else if (action === "probes") out(ops.kbProbes());
		else {
			console.error(`未知 kb 子命令：${action}\n\n${USAGE}`);
			process.exit(1);
		}
	} else if (group === "validate") {
		out(ops.validatePath(action || positional[0] || ".", { block: flags.block }));
	} else if (group === "search") {
		out(ops.searchReference(positional[0] || action || "", { gameDir, scope: flags.scope || "all", byId: Boolean(flags.id), top: Number(flags.top) || 5 }));
	} else if (group === "block") {
		if (action === "list") out(ops.blockRead(positional[0], null));
		else if (action === "read") out(ops.blockRead(positional[0], positional[1]));
		else if (action === "write") {
			if (!flags.json) out({ ok: false, error: "需要 --json '<区块数组 JSON>'" });
			else out(ops.blockWrite(positional[0], JSON.parse(flags.json), { declaredDeletes: flags.deletes ? String(flags.deletes).split(",") : [] }));
		} else if (action === "rollback") {
			out(ops.blockRollback(positional[0], { backupFile: flags.bak }));
		} else {
			console.error(`未知 block 子命令：${action}\n\n${USAGE}`);
			process.exit(1);
		}
	} else if (group === "scaffold") {
		out(
			ops.scaffold(action, {
				name: flags.name,
				idPrefix: flags.prefix,
				style: flags.style,
				id: flags.id,
				title: flags.title,
				desc: flags.desc,
				type: flags.type,
				subtype: flags.subtype,
				fullimage: Boolean(flags.fullimage),
				destroy: flags.destroy,
			}),
		);
	} else if (group === "design") {
		const desc = [action, ...positional].filter(Boolean).join(" ");
		out(ops.designSkill(desc, { gameDir, mode: flags.mode || "create", preferExt: flags.ext || null, top: Number(flags.top) || 6 }));
	} else if (group === "engine") {
		const q = [action, ...positional].filter(Boolean).join(" ");
		out(ops.engineLookup(q, { gameDir, top: Number(flags.top) || 5, maxLines: Number(flags["max-lines"]) || 45 }));
	} else if (group === "ext") {
		if (action === "list") out(ops.listExtensions(gameDir));
		else {
			console.error(`未知 ext 子命令：${action}\n\n${USAGE}`);
			process.exit(1);
		}
	} else {
		console.error(`未知命令组：${group}\n\n${USAGE}`);
		process.exit(1);
	}
} catch (error) {
	out({ ok: false, error: error.message, stack: error.stack?.split("\n").slice(0, 5) });
}
