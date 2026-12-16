/**
 * 症状分诊：把「报错文本 / 现象描述」映射到最可能的坑。
 *
 * 这是整套件效率收益最大的单点：过去报错来了要人工翻 83KB 文档猜根因，
 * 现在一次调用直接给 Top-N 坑（含修复代码与引擎证据）。
 *
 * 匹配策略（按权重降序）：
 *   1. 症状路由表命中（symptoms.json 的 match 关键词）      +10/词
 *   2. 坑自身的 symptoms 原文互为子串                      +8
 *   3. 报错里的引擎符号名命中 evidence[].symbol            +6
 *   4. 标题命中                                            +5
 *   5. 标签命中                                            +2
 *   6. 中文 2-gram 模糊命中（标题+症状+成因）               +1/gram（上限 12）
 *
 * 不用向量/模型：知识库规模小（百级条目），字面匹配足够准且完全可解释。
 */
import { loadKnowledgeBase } from "./load.js";

/** 中文 2-gram 切分（英文/数字按空白与标点切词）。 */
export function grams(text) {
	const out = new Set();
	const normalized = String(text || "").toLowerCase();
	// 英文/标识符按非字母数字切
	for (const token of normalized.split(/[^a-z0-9_$.]+/)) {
		if (token.length >= 2) out.add(token);
	}
	// 中文连续段做 2-gram
	const cjk = normalized.match(/[\u4e00-\u9fff]+/g) || [];
	for (const run of cjk) {
		if (run.length === 1) out.add(run);
		for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
	}
	return out;
}

function countHits(haystackGrams, text) {
	let hits = 0;
	for (const gram of haystackGrams) {
		if (text.includes(gram)) hits++;
	}
	return hits;
}

/**
 * 分诊。
 * @param {string} text 报错文本或现象描述
 * @param {object} [options]
 * @param {number} [options.top=5]
 * @param {string} [options.kbRoot]
 * @returns {{ok:boolean, query:string, hits:object[], matchedRoutes:object[], errors:string[]}}
 */
export function triage(text, options = {}) {
	const { top = 5, kbRoot } = options;
	const kb = loadKnowledgeBase(kbRoot);
	const query = String(text || "").trim();
	if (!query) return { ok: true, query, hits: [], matchedRoutes: [], errors: kb.errors };

	const lowered = query.toLowerCase();
	const queryGrams = grams(query);

	// 1. 症状路由命中
	const matchedRoutes = [];
	const routeBoost = new Map();
	for (const route of kb.symptoms.routes || []) {
		const matchedKeywords = (route.match || []).filter((kw) => lowered.includes(String(kw).toLowerCase()));
		if (!matchedKeywords.length) continue;
		matchedRoutes.push({ keywords: matchedKeywords, pitfalls: route.pitfalls || [], docs: route.docs || [], note: route.note });
		for (const id of route.pitfalls || []) {
			routeBoost.set(id, (routeBoost.get(id) || 0) + 10 * matchedKeywords.length);
		}
	}

	// 2. 逐坑打分
	const scored = [];
	for (const pitfall of kb.pitfalls) {
		let score = 0;
		const reasons = [];

		const route = routeBoost.get(pitfall.id);
		if (route) {
			score += route;
			reasons.push(`症状路由命中（+${route}）`);
		}

		// 症状原文互为子串
		for (const symptom of pitfall.symptoms) {
			const s = symptom.toLowerCase();
			if (lowered.includes(s) || (s.length >= 6 && s.includes(lowered))) {
				score += 8;
				reasons.push(`症状原文命中「${symptom}」（+8）`);
				break;
			}
		}

		// 报错里的符号名命中 evidence
		for (const ev of pitfall.evidence || []) {
			const symbol = String(ev.symbol || "");
			if (symbol.length >= 3 && lowered.includes(symbol.toLowerCase())) {
				score += 6;
				reasons.push(`引擎符号命中「${symbol}」（+6）`);
				break;
			}
		}

		// 标题命中
		if (pitfall.title.toLowerCase().split(/[\s，,。·]+/).some((part) => part.length >= 3 && lowered.includes(part))) {
			score += 5;
			reasons.push("标题片段命中（+5）");
		}

		// 标签命中
		for (const tag of pitfall.tags || []) {
			if (tag.length >= 2 && lowered.includes(tag.toLowerCase())) {
				score += 2;
				reasons.push(`标签命中「${tag}」（+2）`);
				break;
			}
		}

		// 模糊
		const corpus = `${pitfall.title} ${pitfall.symptoms.join(" ")} ${pitfall.cause}`.toLowerCase();
		const fuzzy = Math.min(12, countHits(queryGrams, corpus));
		if (fuzzy) {
			score += fuzzy;
			reasons.push(`2-gram 模糊命中 ${fuzzy} 项（+${fuzzy}）`);
		}

		// 精编加权：带 probe/detector 的条目经过正反例验证，置信度高于迁移条目。
		// 迁移条目（migrated:true）的 symptoms 由标题兜底，容易靠 2-gram 误命中，
		// 不加权会让 123KB 的 legacy 挤掉精编条目的 Top-3。
		if (pitfall.probe && pitfall.detector) {
			score += 6;
			reasons.push("精编条目（有探针+机器检查，+6）");
		} else if (pitfall.probe || pitfall.detector) {
			score += 3;
			reasons.push("精编条目（有探针或机器检查，+3）");
		}
		if (pitfall.migrated) {
			score = Math.max(0, score - 4);
			reasons.push("迁移条目（symptoms 由标题兜底，置信度低，-4）");
		}

		if (score > 0) scored.push({ pitfall, score, reasons });
	}

	scored.sort((a, b) => b.score - a.score || a.pitfall.id.localeCompare(b.pitfall.id));
	const hits = scored.slice(0, top).map(({ pitfall, score, reasons }) => ({
		id: pitfall.id,
		title: pitfall.title,
		score,
		reasons,
		severity: pitfall.severity || "info",
		symptoms: pitfall.symptoms,
		cause: pitfall.cause,
		fix: pitfall.fix,
		evidence: pitfall.evidence || [],
		probe: pitfall.probe,
		detector: pitfall.detector || null,
		docs: pitfall.docs || [],
		references: pitfall.references || [],
	}));

	return { ok: true, query, hits, matchedRoutes, errors: kb.errors };
}

/**
 * 关键词检索（不限定症状）。
 */
export function search(query, options = {}) {
	const { top = 10, kbRoot } = options;
	const kb = loadKnowledgeBase(kbRoot);
	const lowered = String(query || "").toLowerCase();
	const queryGrams = grams(query);
	const results = [];

	for (const pitfall of kb.pitfalls) {
		const corpus = `${pitfall.id} ${pitfall.title} ${pitfall.symptoms.join(" ")} ${pitfall.cause} ${pitfall.fix} ${(pitfall.tags || []).join(" ")}`.toLowerCase();
		let score = 0;
		if (corpus.includes(lowered)) score += 20;
		score += Math.min(15, countHits(queryGrams, corpus));
		if (score > 0) results.push({ kind: "pitfall", id: pitfall.id, title: pitfall.title, score, entry: pitfall });
	}
	for (const rule of kb.rules) {
		const corpus = `${rule.id} ${rule.title} ${rule.check} ${(rule.tags || []).join(" ")}`.toLowerCase();
		let score = 0;
		if (corpus.includes(lowered)) score += 20;
		score += Math.min(15, countHits(queryGrams, corpus));
		if (score > 0) results.push({ kind: "rule", id: rule.id, title: rule.title, score, entry: rule });
	}

	results.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
	return { ok: true, query, results: results.slice(0, top), errors: kb.errors };
}
