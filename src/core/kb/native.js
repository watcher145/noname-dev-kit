/**
 * L0-A 原生知识图谱运行时加载与位图交集查询：
 *   - Uint32Array 位图微秒级多元素交集（10,473+ 原生技能仅 ~328 个 uint32 字/元素）
 *   - 中文描述 -> 语义元素提取
 *   - 交集后高频共现元素与关联坑（pitfalls）自动回链
 *   - 原生卡牌表（cards.jsonl）检索
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = resolve(HERE, "..", "..", "..");
const NATIVE_DIR = join(KIT_ROOT, "kb", "native");

let CACHE = null;

function readJsonl(file) {
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split(/\r?\n/)
		.filter((l) => l.trim())
		.map((l) => JSON.parse(l));
}

function decodeBitmap(b64, wordCount) {
	const buf = Buffer.from(b64, "base64");
	const words = new Uint32Array(wordCount);
	const view = new Uint32Array(buf.buffer, buf.byteOffset, Math.min(wordCount, Math.floor(buf.byteLength / 4)));
	words.set(view);
	return words;
}

function popcnt32(v) {
	v = v - ((v >>> 1) & 0x55555555);
	v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
	return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function clearNativeKbCache() {
	CACHE = null;
}

export function loadNativeKb() {
	if (CACHE) return CACHE;
	const skillsPath = join(NATIVE_DIR, "skills-index.json");
	const elementsPath = join(NATIVE_DIR, "elements.jsonl");
	const bitmapsPath = join(NATIVE_DIR, "bitmaps.json");
	const cardsPath = join(NATIVE_DIR, "cards.jsonl");
	const metaPath = join(NATIVE_DIR, "meta.json");

	if (!existsSync(skillsPath) || !existsSync(elementsPath) || !existsSync(bitmapsPath)) {
		return { ok: false, ready: false, skills: [], elements: [], cards: [], byElementId: new Map(), bitmaps: new Map(), wordCount: 0 };
	}

	const skills = JSON.parse(readFileSync(skillsPath, "utf8"));
	const elements = readJsonl(elementsPath);
	const rawBitmaps = JSON.parse(readFileSync(bitmapsPath, "utf8"));
	const cards = readJsonl(cardsPath);
	const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {};

	const wordCount = rawBitmaps.wordCount || Math.ceil(skills.length / 32);
	const bitmaps = new Map();
	for (const [elId, b64] of Object.entries(rawBitmaps.bitmaps || {})) {
		bitmaps.set(elId, decodeBitmap(b64, wordCount));
	}

	const byElementId = new Map(elements.map((e) => [e.id, e]));
	const bySkillId = new Map(skills.map((s) => [s.id, s]));
	const byCardId = new Map(cards.map((c) => [c.id, c]));

	CACHE = { ok: true, ready: true, meta, skills, elements, cards, bitmaps, wordCount, byElementId, bySkillId, byCardId };
	return CACHE;
}

/**
 * 从中文技能描述或关键字中提取匹配的 L0-A 元素 ID。
 */
export function extractElementsFromQuery(text) {
	const kb = loadNativeKb();
	if (!kb.ready || !text) return [];
	const q = String(text);
	const qLower = q.toLowerCase();
	const matched = [];

	for (const el of kb.elements) {
		let score = 0;
		const hitAliases = [];
		if (qLower === el.id.toLowerCase() || qLower.includes(el.id.toLowerCase())) {
			score += 20;
			hitAliases.push(el.id);
		}
		for (const al of el.aliases || []) {
			if (!al || al.length < 2) continue;
			if (qLower.includes(al.toLowerCase())) {
				score += el.tier === 2 ? 12 : 6;
				hitAliases.push(al);
			}
		}
		if (score > 0) {
			matched.push({
				id: el.id,
				label: el.label,
				category: el.category,
				tier: el.tier,
				freq: el.freq,
				score,
				hitAliases,
			});
		}
	}

	matched.sort((a, b) => b.score - a.score || a.freq - b.freq);
	return matched;
}

/**
 * 多元素 Uint32Array 位图交集查询。
 * 若全部元素同时求交为空，会自动回退返回前 1 个或最特异子集的交集，不让调用方空手而归。
 */
export function intersectElementBitmaps(elementIds, options = {}) {
	const { limit = 10 } = options;
	const kb = loadNativeKb();
	if (!kb.ready) return { ok: false, error: "L0-A 原生位图未构建，请先运行 tools/build-native-kb.mjs" };

	const validIds = (elementIds || []).filter((id) => kb.bitmaps.has(id));
	if (validIds.length === 0) {
		return { ok: true, queried: [], count: 0, fallbackUsed: false, skills: [], pitfalls: [], cooccurs: [] };
	}

	const runAnd = (ids) => {
		const acc = new Uint32Array(kb.bitmaps.get(ids[0]));
		for (let i = 1; i < ids.length; i++) {
			const bm = kb.bitmaps.get(ids[i]);
			for (let w = 0; w < kb.wordCount; w++) {
				acc[w] &= bm[w];
			}
		}
		let count = 0;
		for (let w = 0; w < kb.wordCount; w++) {
			if (acc[w]) count += popcnt32(acc[w]);
		}
		return { acc, count };
	};

	let usedIds = [...validIds];
	let { acc, count } = runAnd(usedIds);
	let fallbackUsed = false;

	// 若严格交集为空，保留最特异（freq 最小）的元素做渐进收缩
	if (count === 0 && usedIds.length > 1) {
		const byFreq = [...usedIds].sort((a, b) => (kb.byElementId.get(a)?.freq || 99999) - (kb.byElementId.get(b)?.freq || 99999));
		for (let len = byFreq.length - 1; len >= 1; len--) {
			const sub = runAnd(byFreq.slice(0, len));
			if (sub.count > 0) {
				usedIds = byFreq.slice(0, len);
				acc = sub.acc;
				count = sub.count;
				fallbackUsed = true;
				break;
			}
		}
	}

	// 收集命中的技能（最多采样前 300 条再按可读性/是否有 AI 排序取 top limit）
	const hitsIdx = [];
	for (let w = 0; w < kb.wordCount && hitsIdx.length < 300; w++) {
		let word = acc[w];
		if (!word) continue;
		const base = w << 5;
		while (word) {
			const tz = Math.clz32(word & -word) ^ 31;
			const idx = base + tz;
			if (idx < kb.skills.length) hitsIdx.push(idx);
			word &= word - 1;
		}
	}

	hitsIdx.sort((a, b) => {
		const sa = kb.skills[a];
		const sb = kb.skills[b];
		const ra = (sa.d ? 20 : 0) + (!sa.parent ? 8 : 0) + (sa.ai?.length ? 5 : 0);
		const rb = (sb.d ? 20 : 0) + (!sb.parent ? 8 : 0) + (sb.ai?.length ? 5 : 0);
		return rb - ra;
	});

	const skills = hitsIdx.slice(0, limit).map((idx) => {
		const s = kb.skills[idx];
		return {
			id: s.id,
			name: s.n || s.id,
			desc: s.d || "",
			file: s.f,
			line: s.l,
			aiKeys: s.ai || [],
			methods: s.m || [],
			pres: s.pr || null,
		};
	});

	// 统计共现元素（排除已查询的）+ 汇集关联 pitfalls
	const usedSet = new Set(usedIds);
	const coCounts = new Map();
	for (const idx of hitsIdx.slice(0, 120)) {
		for (const elId of kb.skills[idx].els || []) {
			if (!usedSet.has(elId)) {
				coCounts.set(elId, (coCounts.get(elId) || 0) + 1);
			}
		}
	}
	const cooccurs = [...coCounts.entries()]
		.filter(([id]) => (kb.byElementId.get(id)?.tier || 2) === 2)
		.sort((a, b) => b[1] - a[1])
		.slice(0, 6)
		.map(([id, n]) => ({ id, label: kb.byElementId.get(id)?.label || id, hits: n }));

	const pitfallSet = new Set();
	for (const id of validIds) {
		for (const pid of kb.byElementId.get(id)?.pitfalls || []) pitfallSet.add(pid);
	}

	return {
		ok: true,
		queried: usedIds,
		requested: elementIds,
		fallbackUsed,
		count,
		skills,
		cooccurs,
		pitfalls: [...pitfallSet],
	};
}

export function getElementInfo(elementId) {
	const kb = loadNativeKb();
	if (!kb.ready) return null;
	return kb.byElementId.get(elementId) || null;
}

export function lookupNativeCard(query, options = {}) {
	const { top = 5 } = options;
	const kb = loadNativeKb();
	if (!kb.ready) return [];
	const q = String(query || "").trim().toLowerCase();
	if (!q) return [];
	const exact = kb.byCardId.get(q);
	if (exact) return [exact];
	const scored = [];
	for (const c of kb.cards) {
		let s = 0;
		if ((c.name || "").toLowerCase() === q) s += 50;
		else if ((c.name || "").toLowerCase().includes(q)) s += 20;
		if ((c.info || "").toLowerCase().includes(q)) s += 10;
		if (s > 0) scored.push({ ...c, score: s });
	}
	scored.sort((a, b) => b.score - a.score);
	return scored.slice(0, top);
}
