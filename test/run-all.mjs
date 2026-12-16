/**
 * 全部测试串跑。
 */
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const tests = ["triage-acceptance.mjs", "validate-rules.mjs", "blocks.mjs", "search.mjs", "l0-l1-engine.mjs", "dsh-plugin.mjs", "mcp-smoke.mjs"];

let failed = 0;
for (const name of tests) {
	console.log(`\n========== ${name} ==========`);
	const result = spawnSync(process.execPath, [join(HERE, name)], { stdio: "inherit", cwd: join(HERE, "..") });
	if (result.status !== 0) {
		failed++;
		console.log(`!! ${name} 未通过（exit ${result.status}）`);
	}
}

console.log(`\n========== 汇总 ==========`);
if (failed) {
	console.log(`${failed}/${tests.length} 个测试文件未通过`);
	process.exit(1);
}
console.log(`全部 ${tests.length} 个测试文件通过`);
