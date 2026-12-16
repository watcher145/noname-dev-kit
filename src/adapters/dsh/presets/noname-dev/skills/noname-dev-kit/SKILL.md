---
name: noname-dev-kit
description: 无名杀(Noname)扩展开发套件。在编写/修改无名杀技能、卡牌、武将、模式或排查引擎报错时使用。
---

# 无名杀扩展开发工作流（L0-A 原生图谱 + L0-B 扩展模糊与蓝图 + 引擎源码直查）

## 1. 任务入口
- 任何无名杀扩展开发/排错任务开始时，先调用 `noname_kb_start` 获取症状路由表、引擎版本与当前扩展概况。
- 遇到报错堆栈或异常现象，先调用 `noname_triage`，不要凭记忆猜根因。

## 2. 写新技能 / 新卡 / 改技能流程
1. **一站式设计勘察**：写新技能、自定义卡牌或复杂改写前，先调用 `noname_design_skill(description, { mode, preferExt })`，一次拿到：
   - **L0-A 原生知识图谱**：中文描述匹配的语义元素、`Uint32Array` 位图交集命中的最佳原生基准技能、双向关联的已知陷阱、`ai-patterns`（AI 四大流水线/CacheContext）与 `presentation`（mark/markimage/dynamicTranslate/gaintag/明置）规范。
   - **L0-B 扩展模糊检索与蓝图**：带 **A/B/C 可移植性评级**与外部依赖探测的扩展参考；涉及自定义卡牌、原生牌流程包装、自定义 UI 防重叠或从零机制搭建时直接附带对应蓝图。
2. **多源参考检索**：需要进一步扩大或按牌名/ID检索源码时，调用 `noname_search_reference`（`scope: "native" | "card" | "extension" | "all"`）；**涉及改写原生卡牌流程时，必先用 `scope: "card"` 查清原卡源码**。
3. **底层引擎直查**：需要核对事件写入字段（如 `content.js` 中 `useCard`/`lose`/`judge`/`damage`）或 `Player`/`Card`/`GameEvent` 方法签名时，直接调用 `noname_engine_lookup`（如 `"content:useCard"` 或 `"player:damage"`），不再凭记忆猜测引擎行为。
4. **安全局部写回**：修改大文件时，先用 `noname_block_read` 读取目标区块（支持无锚点存量属性的 AST 虚拟只读），再用 `noname_block_write` 写回（自动按需加锚、外部备份、增量语法/规则校验、保真与防丢 ID）。写错可用 `noname_block_rollback` 回滚。生成新武将/新卡牌可用 `noname_scaffold("character" | "card" | "skill" | ...)`。
5. **独立静态校验与知识沉淀**：校验使用 `noname_validate`；发现新坑或新改卡流程时调用 `noname_kb_add`（附 `applies.elements` 与 `references`）沉淀入库。
6. **严禁对生产文件做破坏性测试**：测试脚本与守卫检查一律在临时目录执行。
