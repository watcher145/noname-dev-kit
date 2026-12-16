/**
 * 知识库条目格式（JSON Schema 2020-12 子集）。
 *
 * 设计依据：ESLint 规则模型 —— 每条知识 = 结构化元数据 + 引擎证据 + 正反例探针。
 * 关键约束：
 *   · evidence[].symbol 必填（函数名/属性名），file 仅供定位 —— 行号会漂移，符号名不会
 *   · probe 必填（bad + good）—— 无探针的规则视为未验证，不入库
 *   · symptoms 必填且非空 —— triage 靠它命中
 */

export const PITFALL_SCHEMA = {
	type: "object",
	required: ["id", "title", "symptoms", "cause", "fix"],
	properties: {
		id: { type: "string", pattern: "^P-[a-z0-9-]+$" },
		title: { type: "string", minLength: 4 },
		severity: { enum: ["crash", "logic", "present", "perf", "info"] },
		symptoms: { type: "array", items: { type: "string" }, minItems: 1 },
		cause: { type: "string", minLength: 8 },
		fix: { type: "string", minLength: 8 },
		evidence: {
			type: "array",
			items: {
				type: "object",
				required: ["file", "symbol"],
				properties: {
					file: { type: "string" },
					symbol: { type: "string" },
					line: { type: "integer" },
					note: { type: "string" },
				},
			},
		},
		probe: {
			type: "object",
			required: ["bad", "good"],
			properties: {
				bad: { type: "string", minLength: 4 },
				good: { type: "string", minLength: 4 },
				note: { type: "string" },
			},
		},
		applies: {
			type: "object",
			properties: {
				api: { type: "array", items: { type: "string" } },
				event: { type: "array", items: { type: "string" } },
				zone: { type: "array", items: { type: "string" } },
			},
		},
		detector: { type: "string" },
		docs: { type: "array", items: { type: "string" } },
		tags: { type: "array", items: { type: "string" } },
		since: { type: "string" },
		related: { type: "array", items: { type: "string" } },
		references: {
			type: "array",
			items: {
				type: "object",
				required: ["id"],
				properties: {
					id: { type: "string" },
					source: { enum: ["native", "extension", "card"] },
					note: { type: "string" },
				},
			},
		},
	},
};

export const RULE_SCHEMA = {
	type: "object",
	required: ["id", "title", "check", "probe"],
	properties: {
		id: { type: "string", pattern: "^R-[a-z0-9-]+$" },
		title: { type: "string", minLength: 4 },
		check: { type: "string", minLength: 8 },
		severity: { enum: ["error", "warn", "review"] },
		detector: { type: "string" },
		probe: {
			type: "object",
			required: ["bad", "good"],
			properties: {
				bad: { type: "string" },
				good: { type: "string" },
			},
		},
		enabled: { type: "boolean" },
		tags: { type: "array", items: { type: "string" } },
	},
};

export const SYMPTOM_SCHEMA = {
	type: "object",
	required: ["version", "routes"],
	properties: {
		version: { type: "integer" },
		routes: {
			type: "array",
			items: {
				type: "object",
				required: ["match", "pitfalls"],
				properties: {
					match: { type: "array", items: { type: "string" }, minItems: 1 },
					pitfalls: { type: "array", items: { type: "string" } },
					docs: { type: "array", items: { type: "string" } },
					note: { type: "string" },
				},
			},
		},
	},
};

/**
 * 跨字段约束（schema 表达不了的部分）。
 * 铁律：**有 detector 必须有 probe** —— 机器检查没有正反例就等于没验证
 * （自检指南.md 记录了 4 条「满足全部四条标准却全错」的规则）。
 */
export function crossFieldChecks(entry, kind) {
	const errors = [];
	const warnings = [];
	if (kind === "pitfall") {
		if (entry.detector && !entry.probe) {
			errors.push(`${entry.id}: 有 detector 但缺 probe —— 机器检查必须附正反例探针`);
		}
		if (entry.probe && (!entry.probe.bad || !entry.probe.good)) {
			errors.push(`${entry.id}: probe 必须同时有 bad 与 good`);
		}
		// symbol 缺失是警告不是错误：迁移条目只有行号，行号会漂移所以不可靠，
		// 但条目本身仍可用于 triage —— 知识可用性优先于证据完备性。
		for (const ev of entry.evidence || []) {
			if (!ev.symbol) warnings.push(`${entry.id}: evidence ${ev.file}:${ev.line ?? "?"} 缺 symbol（kb verify 无法校验该证据）`);
		}
		if (entry.migrated) {
			warnings.push(`${entry.id}: 迁移条目，symptoms 由标题兜底，需人工校对`);
		}
	}
	if (kind === "rule") {
		if (entry.enabled !== false && !entry.probe) {
			errors.push(`${entry.id}: 启用的规则缺 probe`);
		}
	}
	return { errors, warnings };
}

/**
 * 极简 JSON Schema 校验（只支持本文件用到的关键字）。
 * 不引第三方依赖：知识库校验是门禁，不该因为依赖缺失而跳过。
 */
export function validateEntry(entry, schema, path = "entry") {
	const errors = [];
	if (!entry || typeof entry !== "object") return [`${path}: 不是对象`];

	for (const key of schema.required || []) {
		if (entry[key] === undefined || entry[key] === null) errors.push(`${path}.${key}: 缺失必填字段`);
	}
	for (const [key, spec] of Object.entries(schema.properties || {})) {
		const value = entry[key];
		if (value === undefined || value === null) continue;
		if (spec.type === "string") {
			if (typeof value !== "string") errors.push(`${path}.${key}: 应为字符串`);
			else {
				if (spec.minLength && value.length < spec.minLength) errors.push(`${path}.${key}: 长度不足 ${spec.minLength}`);
				if (spec.pattern && !new RegExp(spec.pattern).test(value)) errors.push(`${path}.${key}: 不匹配 ${spec.pattern}`);
			}
		} else if (spec.type === "array") {
			if (!Array.isArray(value)) errors.push(`${path}.${key}: 应为数组`);
			else {
				if (spec.minItems && value.length < spec.minItems) errors.push(`${path}.${key}: 至少 ${spec.minItems} 项`);
				if (spec.items?.type === "string" && value.some((v) => typeof v !== "string")) errors.push(`${path}.${key}: 元素应为字符串`);
			}
		} else if (spec.type === "object") {
			if (typeof value !== "object" || Array.isArray(value)) errors.push(`${path}.${key}: 应为对象`);
			else if (spec.required) errors.push(...validateEntry(value, spec, `${path}.${key}`));
		} else if (spec.type === "integer") {
			if (!Number.isInteger(value)) errors.push(`${path}.${key}: 应为整数`);
		} else if (spec.type === "boolean") {
			if (typeof value !== "boolean") errors.push(`${path}.${key}: 应为布尔`);
		}
		if (spec.enum && !spec.enum.includes(value)) errors.push(`${path}.${key}: 必须是 ${spec.enum.join("/")} 之一`);
	}
	return errors;
}
