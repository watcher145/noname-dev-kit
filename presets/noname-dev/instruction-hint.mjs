/**
 * Instruction hint：模型每轮发言后追加一条提醒。
 *
 * 作用：长会话里模型容易忘记「报错先 triage」「写入走 block_write」。
 * 每轮追加一条短提醒，把铁律拉回注意力。
 *
 * ⚠️ 本文件的 API 形态是按 dsh-noname-kit 同名插件推测的，
 * 所以**必须做到绝不抛错**：任何 API 不匹配都静默降级为 no-op。
 * 理由：preset 里的插件加载失败会拖垮整个 DSH 启动。
 */
export const name = "noname-dev-instruction-hint";

const HINT = [
	"【无名杀开发提醒】",
	"· 报错/行为异常 → 先 noname_triage，不要自己猜根因",
	"· 改代码前 → noname_block_read 读当前真实代码",
	"· 写已带锚点的文件 → 必须 noname_block_write（通用 write/edit 会被守卫拦）",
	"· 改完 → noname_validate（FAIL 必须修，SKIP 不算通过）",
	"· 新坑 → noname_kb_add 且带 probe（bad + good）",
].join("\n");

export function apply(ctx, config) {
	// 任何一步失败都静默降级 —— 提醒是加分项，绝不能因此让宿主起不来
	try {
		if (!ctx || typeof ctx.on !== "function") return;
		const promote = config?.promoteOn || "assistant-message";

		ctx.on(promote, (event) => {
			try {
				if (!event) return;
				// 去重：已经追加过就不再加
				const serialized = (() => {
					try {
						return JSON.stringify(event.messages ?? event.message ?? "");
					} catch {
						return "";
					}
				})();
				if (serialized.includes("【无名杀开发提醒】")) return;

				if (typeof event.append === "function") event.append(HINT);
				else if (Array.isArray(event.messages)) event.messages.push({ role: "system", content: HINT });
			} catch {
				// 单次回调失败不影响宿主
			}
		});
	} catch {
		// 整体失败：静默 no-op
	}
}
