---
name: noname-dev-kit
description: 无名杀(Noname)扩展开发套件：结构化知识库(坑/规则/症状路由)、静态校验门禁、锚点区块读写、骨架生成。写技能、修 bug、建扩展、做玩法、定义机制时使用。
whenToUse: 任务涉及无名杀/Noname 的技能、武将、卡牌、扩展、模式、机制；或工作目录里有 noname.js / extension/ / character/ / card/。
---

# 无名杀开发套件

你在为开源三国杀游戏 Noname（无名杀）写扩展。本套件提供**结构化知识库 + 静态门禁 + 锚点读写**。

## 什么时候用

任务里出现「无名杀 / Noname / 技能 / 武将 / 卡牌 / 扩展 / 模式 / 机制 / 三国杀」，
或工作目录里有 `noname.js` / `extension/` / `character/` / `card/`
⇒ **先调 `noname_kb_start`**。

## 七条铁律

1. **先 `noname_kb_start`** —— 拿症状路由表和引擎版本，不凭记忆写引擎 API
2. **报错先 `noname_triage`** —— 不要自己猜根因
3. **改之前 `noname_block_read`** —— 读当前真实代码，不凭对话记忆
4. **写只走 `noname_block_write`** —— 自动备份 + 校验 + 保真 + 防丢 ID
5. **每个改动后 `noname_validate`** —— FAIL 必须修，SKIP 不算通过
6. **新坑必须 `noname_kb_add` 且带 probe** —— 无探针的机器规则不入库
7. **交付报告五段式** —— 根因(文件:行) → 改动 → 验证 → 进游戏怎么验 → 哪些没验

## 典型会话

### 修 bug（收益最大）

```
noname_kb_start()                        → 路由表 + 引擎版本
noname_triage({ text: "<报错堆栈>" })     → Top-N 坑（含修复代码与引擎证据）
noname_block_read({ file, block })       → 读当前实现
  …改代码…
noname_validate({ code })                → 静态门禁
noname_block_write({ file, blocks })     → 写入（备份+保真+防丢ID）
  若发现新坑：
noname_kb_add({ entry: { …, probe: { bad, good } } })
```

### 写新技能

```
noname_kb_start()
  七问拆解（谁/何时/条件/代价/效果/持续/边界）
noname_kb_search({ query: "<机制关键词>" })   → 该机制有哪些坑
noname_scaffold({ kind: "skill", idPrefix })  → 骨架
  …写 content…
noname_validate / noname_block_write
```

### 建扩展 / 做玩法 / 定义机制

```
noname_scaffold({ kind: "extension" | "mode" | "mechanic", name, idPrefix })
```

## 知识库是什么

`kb/pitfalls/*.jsonl` 每行一条坑，字段：

| 字段 | 作用 |
|---|---|
| `symptoms` | triage 靠它命中（必填） |
| `cause` / `fix` | 根因与修复写法 |
| `evidence[].symbol` | 引擎证据（**符号名**，不用行号——行号会漂移） |
| `probe.bad` / `probe.good` | 正反例（ESLint 模型），有 detector 时必填 |
| `detector` | 对应的机器检查规则 |

`kb/symptoms.json` 是症状 → 坑 ID 的路由表。

## 什么时候**不要**用

- 纯讨论规则设计（不写代码）→ 直接对话
- 改游戏本体引擎（`noname/`、`character/`、`card/`）→ 本套件只管扩展，引擎只读

## 边界（诚实说明）

- 静态校验**拦不住**运行时语义错误（时机错、规则理解错、呈现不对）。知识库负责这一层，靠 `triage` + 人工核对。
- `migrated: true` 的条目 symptoms 由标题兜底，置信度低；triage 已对其降权。
- 校验器的探针自检（`noname_kb_probes`）必须全过，否则规则不可靠。
