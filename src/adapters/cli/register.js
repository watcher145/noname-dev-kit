/**
 * 操作层注册表：CLI / MCP / DSH 三种适配器共用同一组函数。
 *
 * 放在这里而不是各自实现，是为了让三种接入的行为**完全一致** ——
 * 适配器只负责传输与呈现，不含业务逻辑。
 */
import * as opsImpl from "../../core/ops.js";

export const ops = opsImpl;
export default ops;
