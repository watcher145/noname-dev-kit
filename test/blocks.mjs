/**
 * 锚点区块测试。
 */
import { listBlocks, readBlock, writeBlocks, checkFidelity, stripAnchors } from "../src/core/blocks/index.js";

const SRC = `import { lib, game, get } from "noname";

export const skills = {
	//#noname-kit-begin skill:aaa
	aaa: {
		trigger: { player: "damageAfter" },
		content() {},
	},
	//#noname-kit-end skill:aaa
	bbb: { trigger: { player: "phaseBegin" }, content() {} },
};
`;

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

// 1. list
const blocks = listBlocks(SRC);
check("list 找到 1 个区块", blocks.length === 1, `实际 ${blocks.length}`);
check("区块 id 正确", blocks[0]?.id === "aaa" && blocks[0]?.kind === "skill");
check("区块无 broken", !blocks[0]?.broken, blocks[0]?.broken);

// 2. read
const block = readBlock(SRC, "skill", "aaa");
check("read 返回内文", block?.code.includes("trigger: { player: \"damageAfter\" }"));
check("read 不含锚点行", !block?.code.includes("noname-kit-begin"));
check("read 不存在的区块返回 null", readBlock(SRC, "skill", "zzz") === null);

// 3. write 替换
const replaced = writeBlocks(SRC, [{ kind: "skill", id: "aaa", code: "\taaa: {\n\t\ttrigger: { player: \"phaseUseBegin\" },\n\t}," }]);
check("replace 成功", replaced.errors.length === 0, replaced.errors.join("; "));
check("replace 动作标记", replaced.written[0]?.action === "replaced");
check("replace 后内容已变", replaced.code.includes("phaseUseBegin"));
check("replace 后原内容已消失", !replaced.code.includes("damageAfter"));
check("replace 不影响其他技能", replaced.code.includes("bbb:"));
check("replace 后仍只有 1 个区块", listBlocks(replaced.code).length === 1);

// 4. write 追加
const appended = writeBlocks(SRC, [{ kind: "skill", id: "ccc", code: "\tccc: { content() {} }," }]);
check("append 成功", appended.errors.length === 0, appended.errors.join("; "));
check("append 动作标记", appended.written[0]?.action === "appended");
check("append 后有 2 个区块", listBlocks(appended.code).length === 2);
check("append 带锚点", appended.code.includes("//#noname-kit-begin skill:ccc"));

// 5. 非法输入
const bad = writeBlocks(SRC, [{ kind: "unknown", id: "x", code: "" }]);
check("非法 kind 报错", bad.errors.length === 1);
const badId = writeBlocks(SRC, [{ kind: "skill", id: "bad id!", code: "" }]);
check("非法 id 报错", badId.errors.length === 1);

// 6. 保真
const fidelityOk = checkFidelity(SRC, replaced.code, [{ kind: "skill", id: "aaa" }]);
check("授权区块改动 → 保真通过", fidelityOk.ok, JSON.stringify(fidelityOk.changed));

const tampered = replaced.code.replace("bbb: { trigger", "bbb: { hacked: true, trigger");
const fidelityBad = checkFidelity(SRC, tampered, [{ kind: "skill", id: "aaa" }]);
check("未授权改动 → 保真失败", !fidelityBad.ok);
check("保真报出具体区块", fidelityBad.changed.length > 0);

const deleted = writeBlocks(SRC, []).code;
const fidelityDeleted = checkFidelity(SRC, deleted, [{ kind: "skill", id: "aaa" }]);
check("无改动 → 保真通过", fidelityDeleted.ok);

// 7. 剥锚点
const stripped = stripAnchors(SRC);
check("stripAnchors 去掉锚点行", !stripped.includes("noname-kit-begin"));
check("stripAnchors 保留代码", stripped.includes("aaa: {"));

// 8. 语法安全：加锚后的代码必须仍能 node --check
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "ndk-"));
const file = join(dir, "probe.js");
writeFileSync(file, appended.code, "utf8");
const res = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
check("加锚后 node --check 通过", res.status === 0, res.stderr);

console.log(`\n${pass}/${pass + fail} 通过`);
if (fail) process.exit(1);
