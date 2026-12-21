#!/usr/bin/env node
// Zero-dependency `.loom` Single-File Component (SFC) compiler for Loom.
// Compiles Vue 3 Vapor-style `<script>`, `<script setup>`, `<template>`, and `<style scoped>`
// blocks into idiomatic, zero-VDOM `.lin` source files.
//
// Features:
// - `<script>` + `<script setup [name="..."] [props="..."]>`
// - True `[data-v-<hash>]` scoped CSS isolation
// - PascalCase child components, typed props, and `<slot />`
// - `{{ expr }}`, `:attr`, `:class-xxx`, `:style-prop`, `@event[.prevent][.stop]`
// - `v-model`, `v-show`, `v-if` / `v-else-if` / `v-else`, `v-for` + `:key`

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VOID_TAGS = new Set([
	'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
	'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const TAG_HELPERS = {
	div: 'loom.Div()',
	span: 'loom.Span()',
	button: 'loom.Button()',
	input: 'loom.Input()',
	ul: 'loom.Ul()',
	ol: 'loom.Ol()',
	li: 'loom.Li()',
	label: 'loom.Label()',
	a: 'loom.A()',
	header: 'loom.Header()',
	section: 'loom.Section()',
	footer: 'loom.Footer()',
	main: 'loom.MainEl()',
	nav: 'loom.Nav()',
	form: 'loom.Form()',
	p: 'loom.P()',
	h1: 'loom.H1()',
	h2: 'loom.H2()',
	h3: 'loom.H3()',
	strong: 'loom.Strong()',
	em: 'loom.Em()',
	hr: 'loom.Hr()',
	br: 'loom.Br()',
};

function toPascalCase(str) {
	return str
		.replace(/\.[^.]+$/, '')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join('') || 'App';
}

function computeScopeHash(seed) {
	// Deterministic FNV-1a 32-bit hash -> 8 lowercase hex chars
	let h = 0x811c9dc5;
	for (let i = 0; i < seed.length; i += 1) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, '0');
}

function escapeLinString(str) {
	return str
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\r/g, '')
		.replace(/\n/g, '\\n')
		.replace(/\t/g, '\\t')
		.replace(/\$/g, '\\$');
}

function splitTopLevel(str, sepChar) {
	const parts = [];
	let depthParen = 0;
	let depthBracket = 0;
	let inQuote = null;
	let start = 0;
	for (let i = 0; i < str.length; i += 1) {
		const ch = str[i];
		if (inQuote) {
			if (ch === '\\') {
				i += 1;
			} else if (ch === inQuote) {
				inQuote = null;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			inQuote = ch;
		} else if (ch === '(') {
			depthParen += 1;
		} else if (ch === ')') {
			depthParen -= 1;
		} else if (ch === '[') {
			depthBracket += 1;
		} else if (ch === ']') {
			depthBracket -= 1;
		} else if (ch === sepChar && depthParen === 0 && depthBracket === 0) {
			parts.push(str.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(str.slice(start));
	return parts;
}

function scopeSingleSelector(rawSelector, scopeAttr) {
	const sel = rawSelector.trim();
	if (!sel || sel === ':root' || sel === 'from' || sel === 'to' || /^\d+%$/.test(sel)) {
		return sel;
	}
	// Find the start of the rightmost compound selector (after the last top-level combinator).
	let depthParen = 0;
	let depthBracket = 0;
	let inQuote = null;
	let lastCombinatorEnd = 0;
	for (let i = 0; i < sel.length; i += 1) {
		const ch = sel[i];
		if (inQuote) {
			if (ch === '\\') {
				i += 1;
			} else if (ch === inQuote) {
				inQuote = null;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			inQuote = ch;
		} else if (ch === '(') {
			depthParen += 1;
		} else if (ch === ')') {
			depthParen -= 1;
		} else if (ch === '[') {
			depthBracket += 1;
		} else if (ch === ']') {
			depthBracket -= 1;
		} else if (depthParen === 0 && depthBracket === 0 && (ch === ' ' || ch === '\t' || ch === '>' || ch === '+' || ch === '~')) {
			lastCombinatorEnd = i + 1;
		}
	}

	const prefix = sel.slice(0, lastCombinatorEnd);
	const tail = sel.slice(lastCombinatorEnd);
	if (!tail) return sel;

	// Insert `[data-v-xxxx]` before the first top-level `:` (pseudo-class / pseudo-element) in `tail`.
	depthParen = 0;
	depthBracket = 0;
	inQuote = null;
	let pseudoIdx = -1;
	for (let i = 0; i < tail.length; i += 1) {
		const ch = tail[i];
		if (inQuote) {
			if (ch === '\\') {
				i += 1;
			} else if (ch === inQuote) {
				inQuote = null;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			inQuote = ch;
		} else if (ch === '(') {
			depthParen += 1;
		} else if (ch === ')') {
			depthParen -= 1;
		} else if (ch === '[') {
			depthBracket += 1;
		} else if (ch === ']') {
			depthBracket -= 1;
		} else if (ch === ':' && depthParen === 0 && depthBracket === 0) {
			pseudoIdx = i;
			break;
		}
	}

	if (pseudoIdx === -1) {
		return `${prefix}${tail}[${scopeAttr}]`;
	}
	return `${prefix}${tail.slice(0, pseudoIdx)}[${scopeAttr}]${tail.slice(pseudoIdx)}`;
}

export function scopeCss(css, scopeAttr) {
	// Strip block comments cleanly before parsing rules.
	const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
	let out = '';
	let i = 0;
	const n = cleaned.length;

	while (i < n) {
		while (i < n && /\s/.test(cleaned[i])) {
			out += cleaned[i];
			i += 1;
		}
		if (i >= n) break;

		// Read prelude up to '{' or ';'
		const start = i;
		let inQuote = null;
		while (i < n) {
			const ch = cleaned[i];
			if (inQuote) {
				if (ch === '\\') {
					i += 2;
					continue;
				}
				if (ch === inQuote) inQuote = null;
			} else if (ch === '"' || ch === "'") {
				inQuote = ch;
			} else if (ch === '{' || ch === ';') {
				break;
			}
			i += 1;
		}

		const prelude = cleaned.slice(start, i).trim();
		if (i >= n) {
			out += prelude;
			break;
		}
		if (cleaned[i] === ';') {
			out += `${prelude};`;
			i += 1;
			continue;
		}

		// Find matching '}' for '{'
		i += 1; // skip '{'
		const bodyStart = i;
		let depth = 1;
		inQuote = null;
		while (i < n && depth > 0) {
			const ch = cleaned[i];
			if (inQuote) {
				if (ch === '\\') {
					i += 2;
					continue;
				}
				if (ch === inQuote) inQuote = null;
			} else if (ch === '"' || ch === "'") {
				inQuote = ch;
			} else if (ch === '{') {
				depth += 1;
			} else if (ch === '}') {
				depth -= 1;
			}
			i += 1;
		}
		const body = cleaned.slice(bodyStart, i - 1);

		const lowerPrelude = prelude.toLowerCase();
		if (
			lowerPrelude.startsWith('@media') ||
			lowerPrelude.startsWith('@supports') ||
			lowerPrelude.startsWith('@layer') ||
			lowerPrelude.startsWith('@container') ||
			lowerPrelude.startsWith('@document')
		) {
			out += `${prelude} {${scopeCss(body, scopeAttr)}}`;
		} else if (lowerPrelude.startsWith('@')) {
			// @keyframes, @font-face, etc. — preserve untouched
			out += `${prelude} {${body}}`;
		} else {
			const scopedSelectors = splitTopLevel(prelude, ',')
				.map((s) => scopeSingleSelector(s, scopeAttr))
				.filter(Boolean)
				.join(', ');
			out += `${scopedSelectors} {${body}}`;
		}
	}

	return out.trim();
}

function parseTagAttrs(raw) {
	const attrs = [];
	let i = 0;
	const n = raw.length;
	while (i < n) {
		while (i < n && /\s/.test(raw[i])) i += 1;
		if (i >= n) break;
		const nameStart = i;
		while (i < n && !/[\s=/>]/.test(raw[i])) i += 1;
		const name = raw.slice(nameStart, i);
		if (!name) {
			i += 1;
			continue;
		}
		while (i < n && /\s/.test(raw[i])) i += 1;
		if (i < n && raw[i] === '=') {
			i += 1;
			while (i < n && /\s/.test(raw[i])) i += 1;
			let value = '';
			if (i < n && (raw[i] === '"' || raw[i] === "'")) {
				const quote = raw[i++];
				const valStart = i;
				while (i < n && raw[i] !== quote) i += 1;
				value = raw.slice(valStart, i);
				if (i < n && raw[i] === quote) i += 1;
			} else {
				const valStart = i;
				while (i < n && !/[\s/>]/.test(raw[i])) i += 1;
				value = raw.slice(valStart, i);
			}
			attrs.push({ name, value, hasValue: true });
		} else {
			attrs.push({ name, value: '', hasValue: false });
		}
	}
	return attrs;
}

function extractBlocks(source) {
	const scripts = [];
	const styles = [];
	let template = '';

	const tplOpen = /<template(?:\s[^>]*)?>/i.exec(source);
	if (tplOpen) {
		const tplCloseIdx = source.toLowerCase().lastIndexOf('</template>');
		if (tplCloseIdx > tplOpen.index) {
			template = source.slice(tplOpen.index + tplOpen[0].length, tplCloseIdx);
			source = source.slice(0, tplOpen.index) + source.slice(tplCloseIdx + '</template>'.length);
		}
	}

	const blockRe = /<(script|style)([^>]*)>([\s\S]*?)<\/\1>/gi;
	let match;
	while ((match = blockRe.exec(source)) !== null) {
		const kind = match[1].toLowerCase();
		const attrList = parseTagAttrs(match[2] || '');
		const attrMap = Object.fromEntries(attrList.map((a) => [a.name, a.hasValue ? a.value : true]));
		const content = match[3] || '';
		if (kind === 'script') {
			scripts.push({ attrs: attrMap, content });
		} else {
			styles.push({ attrs: attrMap, content });
		}
	}

	return { scripts, template, styles };
}

function splitModuleAndSetupLines(scriptContent) {
	const lines = scriptContent.replace(/\r\n/g, '\n').split('\n');
	const moduleLines = [];
	const setupLines = [];
	let i = 0;

	while (i < lines.length) {
		const line = lines[i];
		const trimmed = line.trim();
		if (trimmed.startsWith('import ') || trimmed.startsWith('const ') || trimmed.startsWith('pub const ')) {
			moduleLines.push(line);
			i += 1;
			continue;
		}
		if (
			trimmed.startsWith('struct ') ||
			trimmed.startsWith('pub struct ') ||
			trimmed.startsWith('enum ') ||
			trimmed.startsWith('pub enum ') ||
			trimmed.startsWith('def ') ||
			trimmed.startsWith('def[')
		) {
			let depth = 0;
			let started = false;
			while (i < lines.length) {
				const cur = lines[i];
				moduleLines.push(cur);
				for (const ch of cur) {
					if (ch === '{') {
						depth += 1;
						started = true;
					} else if (ch === '}') {
						depth -= 1;
					}
				}
				i += 1;
				if (started && depth <= 0) break;
			}
			continue;
		}
		setupLines.push(line);
		i += 1;
	}

	return {
		moduleCode: moduleLines.join('\n').trim(),
		setupCode: setupLines.join('\n').trim(),
	};
}

function parseTemplateAst(html) {
	const root = { type: 'root', children: [] };
	const stack = [root];
	let i = 0;
	const n = html.length;

	while (i < n) {
		if (html.startsWith('<!--', i)) {
			const end = html.indexOf('-->', i + 4);
			i = end === -1 ? n : end + 3;
			continue;
		}
		if (html[i] === '<') {
			if (html[i + 1] === '/') {
				const closeEnd = html.indexOf('>', i + 2);
				if (closeEnd === -1) break;
				const closeTag = html.slice(i + 2, closeEnd).trim().toLowerCase();
				for (let s = stack.length - 1; s >= 1; s -= 1) {
					if (stack[s].tag === closeTag) {
						stack.length = s;
						break;
					}
				}
				i = closeEnd + 1;
				continue;
			}
			let j = i + 1;
			while (j < n && /[A-Za-z0-9_.-]/.test(html[j])) j += 1;
			const rawTag = html.slice(i + 1, j);
			const tag = rawTag.toLowerCase();
			if (!tag) {
				i += 1;
				continue;
			}
			let inQuote = null;
			let k = j;
			while (k < n) {
				const ch = html[k];
				if (inQuote) {
					if (ch === inQuote) inQuote = null;
				} else if (ch === '"' || ch === "'") {
					inQuote = ch;
				} else if (ch === '>') {
					break;
				}
				k += 1;
			}
			if (k >= n) break;
			let attrRaw = html.slice(j, k);
			let selfClosing = false;
			if (attrRaw.trimEnd().endsWith('/')) {
				selfClosing = true;
				attrRaw = attrRaw.trimEnd().slice(0, -1);
			}
			const elNode = {
				type: 'element',
				rawTag,
				tag,
				attrs: parseTagAttrs(attrRaw),
				children: [],
			};
			stack[stack.length - 1].children.push(elNode);
			if (!selfClosing && !VOID_TAGS.has(tag)) {
				stack.push(elNode);
			}
			i = k + 1;
			continue;
		}
		const nextTag = html.indexOf('<', i);
		const textEnd = nextTag === -1 ? n : nextTag;
		const text = html.slice(i, textEnd);
		if (text.trim() !== '') {
			stack[stack.length - 1].children.push({ type: 'text', text });
		}
		i = textEnd;
	}

	return root.children;
}

function isComponentTag(node) {
	return node.type === 'element' && /^[A-Z]/.test(node.rawTag || '');
}

function isSlotTag(node) {
	return node.type === 'element' && node.tag === 'slot';
}

function astContainsSlot(nodes) {
	for (const node of nodes) {
		if (isSlotTag(node)) return true;
		if (node.children && astContainsSlot(node.children)) return true;
	}
	return false;
}

function splitInterpolations(text) {
	const normalized = text.replace(/\r?\n\s*/g, ' ').trim();
	if (!normalized) return [];
	const parts = [];
	const re = /\{\{([\s\S]*?)\}\}/g;
	let lastIdx = 0;
	let m;
	while ((m = re.exec(normalized)) !== null) {
		if (m.index > lastIdx) {
			parts.push({ type: 'static', value: normalized.slice(lastIdx, m.index) });
		}
		parts.push({ type: 'expr', value: m[1].trim() });
		lastIdx = m.index + m[0].length;
	}
	if (lastIdx < normalized.length) {
		parts.push({ type: 'static', value: normalized.slice(lastIdx) });
	}
	return parts;
}

function detectZeroArgHandler(handlerName, allScriptCode) {
	const funZero = new RegExp(`\\bfun\\s+${handlerName}\\s*\\(\\s*\\)`);
	const letZero = new RegExp(`\\blet\\s+${handlerName}\\s*=\\s*\\(\\s*\\)\\s*=>`);
	return funZero.test(allScriptCode) || letZero.test(allScriptCode);
}

function compileEventHandler(rawExpr, allScriptCode, ctx) {
	const expr = rawExpr.trim();
	if (expr.includes('=>')) {
		return expr;
	}
	ctx.usesDom = true;
	if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(expr)) {
		if (detectZeroArgHandler(expr, allScriptCode)) {
			return `(ev: dom.Event) => {\n\t\t_ = ev\n\t\t${expr}()\n\t}`;
		}
		return expr;
	}
	if (/\bev\b/.test(expr)) {
		return `(ev: dom.Event) => {\n\t\t${expr}\n\t}`;
	}
	return `(ev: dom.Event) => {\n\t\t_ = ev\n\t\t${expr}\n\t}`;
}

function compileSlotToViewExpr(node, allScriptCode, ctx) {
	if (!node.children || node.children.length === 0) {
		return 'loom.Fragment(children)';
	}
	const fallbackExpr = compileNodesToViewExpr(node.children, allScriptCode, ctx);
	return `if children.Len() > 0 { loom.Fragment(children) } else { ${fallbackExpr} }`;
}

function compileComponentCallExpr(node, allScriptCode, ctx) {
	const args = [];
	for (const attr of node.attrs) {
		const { name, value } = attr;
		if (
			name === 'v-if' ||
			name === 'v-else-if' ||
			name === 'v-else' ||
			name === 'v-for' ||
			name === ':key' ||
			name === 'v-signal' ||
			name === 'v-equal' ||
			name === 'v-show'
		) {
			continue;
		}
		if (name.startsWith(':')) {
			args.push(value.trim());
		} else {
			args.push(`"${escapeLinString(value)}"`);
		}
	}

	if (node.children && node.children.length > 0) {
		const childViews = collectChildViewExprs(node.children, allScriptCode, ctx);
		const slotLines = ['{', '\tvar __slot = List[loom.View].New()'];
		for (const cv of childViews) {
			slotLines.push(`\t__slot.Push(${cv})`);
		}
		slotLines.push('\t__slot');
		slotLines.push('}');
		args.push(slotLines.join('\n'));
	}

	return `${node.rawTag}(${args.join(', ')})`;
}

function nextTempVar(ctx, prefix) {
	const safe = String(prefix || 'el')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '') || 'el';
	const id = ctx.varCounter;
	ctx.varCounter += 1;
	return `__${safe}_${id}`;
}

function indentBlock(text, indent = '\t') {
	return text
		.split('\n')
		.map((line) => (line.trim() === '' ? '' : `${indent}${line}`))
		.join('\n');
}

function compileSingleNodeToViewExpr(node, allScriptCode, ctx, outerStmts = null) {
	if (isSlotTag(node)) {
		return compileSlotToViewExpr(node, allScriptCode, ctx);
	}
	if (isComponentTag(node)) {
		return compileComponentCallExpr(node, allScriptCode, ctx);
	}
	const stmts = outerStmts || [];
	const elExpr = compileElementToElExpr(node, allScriptCode, ctx, true, stmts);
	if (outerStmts || stmts.length === 0) {
		return `${elExpr}.Build()`;
	}
	const body = [...stmts, `${elExpr}.Build()`].map((s) => indentBlock(s, '\t')).join('\n');
	return `{\n${body}\n}`;
}

function collectConditionalChain(nodes, startIdx) {
	const first = nodes[startIdx];
	const firstCond = first.attrs.find((a) => a.name === 'v-if').value.trim();
	const branches = [{ cond: firstCond, node: first }];
	let fallbackNode = null;
	let idx = startIdx;

	while (idx + 1 < nodes.length && nodes[idx + 1].type === 'element') {
		const next = nodes[idx + 1];
		const elseIfAttr = next.attrs.find((a) => a.name === 'v-else-if');
		if (elseIfAttr) {
			branches.push({ cond: elseIfAttr.value.trim(), node: next });
			idx += 1;
			continue;
		}
		const elseAttr = next.attrs.find((a) => a.name === 'v-else');
		if (elseAttr) {
			fallbackNode = next;
			idx += 1;
		}
		break;
	}

	return { branches, fallbackNode, endIdx: idx };
}

function compileConditionalChain(chain, allScriptCode, ctx) {
	const { branches, fallbackNode } = chain;
	if (branches.length === 1) {
		const thenView = compileSingleNodeToViewExpr(branches[0].node, allScriptCode, ctx);
		if (fallbackNode) {
			const elseView = compileSingleNodeToViewExpr(fallbackNode, allScriptCode, ctx);
			return `loom.Show(() => ${branches[0].cond}, () => ${thenView}, () => ${elseView})`;
		}
		return `loom.ShowWhen(() => ${branches[0].cond}, () => ${thenView})`;
	}

	const lines = ['{', '\tvar __branches = List[loom.SwitchBranch].New()'];
	for (const br of branches) {
		const viewExpr = compileSingleNodeToViewExpr(br.node, allScriptCode, ctx);
		lines.push(`\t__branches.Push(loom.MatchBranch(() => ${br.cond}, () => ${viewExpr}))`);
	}
	const fallbackExpr = fallbackNode
		? compileSingleNodeToViewExpr(fallbackNode, allScriptCode, ctx)
		: 'loom.Empty()';
	lines.push(`\tloom.Switch(__branches, () => ${fallbackExpr})`);
	lines.push('}');
	return lines.join('\n');
}

function compileVFor(node, forExpr, allScriptCode, ctx) {
	const m = /^\s*(?:\(([^)]+)\)|([A-Za-z_][A-Za-z0-9_]*))\s+in\s+([\s\S]+)$/.exec(forExpr);
	if (!m) {
		throw new Error(`Invalid v-for expression: "${forExpr}" (expected "item in listExpr")`);
	}
	const rawParam = (m[1] || m[2]).trim();
	const listExpr = m[3].trim();
	const keyAttr = node.attrs.find((a) => a.name === ':key');
	const sigAttr = node.attrs.find((a) => a.name === 'v-signal');
	const equal = node.attrs.find((a) => a.name === 'v-equal');
	if (equal && (!sigAttr?.value.trim() || !equal.value.trim())) {
		throw new Error('v-equal requires v-signal and a comparison function');
	}
	const itemName = rawParam.split(':')[0].trim();
	const keyExpr = keyAttr ? keyAttr.value.trim() : itemName;
	const itemView = compileSingleNodeToViewExpr(node, allScriptCode, ctx);
	if (sigAttr && sigAttr.value.trim()) {
		const sigParam = sigAttr.value.trim();
		if (equal) {
			return `loom.ForReactiveBy(() => ${listExpr}, (${rawParam}) => "\${${keyExpr}}", ${equal.value.trim()}, (${sigParam}) => ${itemView})`;
		}
		return `loom.ForReactive(() => ${listExpr}, (${rawParam}) => "\${${keyExpr}}", (${sigParam}) => ${itemView})`;
	}
	return `loom.For(() => ${listExpr}, (${rawParam}) => "\${${keyExpr}}", (${rawParam}) => ${itemView})`;
}

function compileElementToElExpr(node, allScriptCode, ctx, skipDirectives = false, stmts = null) {
	const base = TAG_HELPERS[node.tag] || `loom.Element("${escapeLinString(node.tag)}")`;
	const chains = [];
	const inputTypeAttr = node.attrs.find((a) => a.name === 'type');
	const isCheckbox = node.tag === 'input' && inputTypeAttr && inputTypeAttr.value.toLowerCase() === 'checkbox';

	if (ctx.scopeAttr) {
		chains.push(`.Attr("${ctx.scopeAttr}", "")`);
	}

	for (const attr of node.attrs) {
		const { name, value, hasValue } = attr;
		if (
			name === 'v-if' ||
			name === 'v-else-if' ||
			name === 'v-else' ||
			name === 'v-for' ||
			name === ':key' ||
			name === 'v-signal' ||
			name === 'v-equal'
		) {
			if (skipDirectives) continue;
			continue;
		}
		if (name === 'v-show') {
			chains.push(`.DynStyle("display", () => if ${value.trim()} { "" } else { "none" })`);
			continue;
		}
		if (name === 'v-model') {
			if (isCheckbox) {
				chains.push(`.ModelChecked(${value.trim()})`);
			} else {
				chains.push(`.ModelValue(${value.trim()})`);
			}
			continue;
		}
		if (name.startsWith('@')) {
			const spec = name.slice(1).split('.');
			const eventName = spec[0];
			const mods = new Set(spec.slice(1));
			const prevent = mods.has('prevent');
			const stop = mods.has('stop');
			const fnExpr = compileEventHandler(value, allScriptCode, ctx);
			if (prevent || stop) {
				chains.push(`.OnWithOptions("${escapeLinString(eventName)}", ${prevent}, ${stop}, ${fnExpr})`);
			} else {
				const eventMethodMap = {
					click: 'OnClick',
					dblclick: 'OnDblClick',
					input: 'OnInput',
					change: 'OnChange',
					keydown: 'OnKeyDown',
					keyup: 'OnKeyUp',
					submit: 'OnSubmit',
				};
				if (eventMethodMap[eventName]) {
					chains.push(`.${eventMethodMap[eventName]}(${fnExpr})`);
				} else {
					chains.push(`.On("${escapeLinString(eventName)}", ${fnExpr})`);
				}
			}
			continue;
		}
		if (name.startsWith(':class-')) {
			const clsName = name.slice(':class-'.length);
			chains.push(`.DynClass("${escapeLinString(clsName)}", () => ${value.trim()})`);
			continue;
		}
		if (name.startsWith(':style-')) {
			const propName = name.slice(':style-'.length);
			chains.push(`.DynStyle("${escapeLinString(propName)}", () => ${value.trim()})`);
			continue;
		}
		if (name.startsWith(':')) {
			const attrName = name.slice(1);
			if (attrName === 'value') {
				chains.push(`.DynValue(() => ${value.trim()})`);
			} else if (attrName === 'checked') {
				chains.push(`.DynChecked(() => ${value.trim()})`);
			} else if (attrName === 'disabled') {
				chains.push(`.DynDisabled(() => ${value.trim()})`);
			} else {
				const expr = value.trim();
				const dynExpr = expr.startsWith('"') && expr.endsWith('"') ? expr : `"\${${expr}}"`;
				chains.push(`.DynAttrStr("${escapeLinString(attrName)}", () => ${dynExpr})`);
			}
			continue;
		}
		if (name === 'id') {
			chains.push(`.Id("${escapeLinString(value)}")`);
		} else if (name === 'class') {
			chains.push(`.Class("${escapeLinString(value)}")`);
		} else if (name === 'type') {
			chains.push(`.Type("${escapeLinString(value)}")`);
		} else if (name === 'placeholder') {
			chains.push(`.Placeholder("${escapeLinString(value)}")`);
		} else if (name === 'href') {
			chains.push(`.Href("${escapeLinString(value)}")`);
		} else if (name === 'for') {
			chains.push(`.ForId("${escapeLinString(value)}")`);
		} else if (name === 'value') {
			chains.push(`.Value("${escapeLinString(value)}")`);
		} else if (name === 'checked') {
			chains.push(`.Checked(${hasValue ? value !== 'false' : true})`);
		} else if (name === 'disabled') {
			chains.push(`.Disabled(${hasValue ? value !== 'false' : true})`);
		} else {
			chains.push(`.Attr("${escapeLinString(name)}", "${escapeLinString(value)}")`);
		}
	}

	const kids = node.children;
	for (let idx = 0; idx < kids.length; idx += 1) {
		const child = kids[idx];
		if (child.type === 'text') {
			const parts = splitInterpolations(child.text);
			for (const p of parts) {
				if (p.type === 'static') {
					chains.push(`.Text("${escapeLinString(p.value)}")`);
				} else {
					chains.push(`.DynText(() => "\${${p.value}}")`);
				}
			}
			continue;
		}
		if (child.type === 'element') {
			if (isSlotTag(child)) {
				const slotExpr = compileSlotToViewExpr(child, allScriptCode, ctx);
				if (stmts) {
					const v = nextTempVar(ctx, 'slot');
					stmts.push(`let ${v} = ${slotExpr}`);
					chains.push(`.Child(${v})`);
				} else {
					chains.push(`.Child(${slotExpr})`);
				}
				continue;
			}
			const hasVFor = child.attrs.find((a) => a.name === 'v-for');
			const hasVIf = child.attrs.find((a) => a.name === 'v-if');
			if (hasVFor) {
				const forExpr = compileVFor(child, hasVFor.value, allScriptCode, ctx);
				if (stmts) {
					const v = nextTempVar(ctx, 'for');
					stmts.push(`let ${v} = ${forExpr}`);
					chains.push(`.Child(${v})`);
				} else {
					chains.push(`.Child(${forExpr})`);
				}
				continue;
			}
			if (hasVIf) {
				const chain = collectConditionalChain(kids, idx);
				idx = chain.endIdx;
				const condExpr = compileConditionalChain(chain, allScriptCode, ctx);
				if (stmts) {
					const v = nextTempVar(ctx, 'show');
					stmts.push(`let ${v} = ${condExpr}`);
					chains.push(`.Child(${v})`);
				} else {
					chains.push(`.Child(${condExpr})`);
				}
				continue;
			}
			if (isComponentTag(child)) {
				const compExpr = compileComponentCallExpr(child, allScriptCode, ctx);
				if (stmts) {
					const v = nextTempVar(ctx, child.rawTag);
					stmts.push(`let ${v} = ${compExpr}`);
					chains.push(`.Child(${v})`);
				} else {
					chains.push(`.Child(${compExpr})`);
				}
				continue;
			}
			if (stmts) {
				const childExpr = compileElementToElExpr(child, allScriptCode, ctx, false, stmts);
				const v = nextTempVar(ctx, child.tag);
				stmts.push(`let ${v} = ${childExpr}`);
				chains.push(`.ChildEl(${v})`);
			} else {
				chains.push(`.ChildEl(${compileElementToElExpr(child, allScriptCode, ctx)})`);
			}
		}
	}

	return base + chains.join('');
}

function collectChildViewExprs(nodes, allScriptCode, ctx, outerStmts = null) {
	const viewExprs = [];
	for (let idx = 0; idx < nodes.length; idx += 1) {
		const node = nodes[idx];
		if (node.type === 'text') {
			const parts = splitInterpolations(node.text);
			for (const p of parts) {
				if (p.type === 'static') {
					viewExprs.push(`loom.Text("${escapeLinString(p.value)}")`);
				} else {
					viewExprs.push(`loom.DynText(() => "\${${p.value}}")`);
				}
			}
			continue;
		}
		if (node.type === 'element') {
			if (isSlotTag(node)) {
				viewExprs.push(compileSlotToViewExpr(node, allScriptCode, ctx));
				continue;
			}
			const hasVFor = node.attrs.find((a) => a.name === 'v-for');
			const hasVIf = node.attrs.find((a) => a.name === 'v-if');
			if (hasVFor) {
				viewExprs.push(compileVFor(node, hasVFor.value, allScriptCode, ctx));
			} else if (hasVIf) {
				const chain = collectConditionalChain(nodes, idx);
				idx = chain.endIdx;
				viewExprs.push(compileConditionalChain(chain, allScriptCode, ctx));
			} else if (isComponentTag(node)) {
				viewExprs.push(compileComponentCallExpr(node, allScriptCode, ctx));
			} else {
				viewExprs.push(compileSingleNodeToViewExpr(node, allScriptCode, ctx, outerStmts));
			}
		}
	}
	return viewExprs;
}

function compileNodesToViewExpr(nodes, allScriptCode, ctx, outerStmts = null) {
	const viewExprs = collectChildViewExprs(nodes, allScriptCode, ctx, outerStmts);
	if (viewExprs.length === 0) {
		return 'loom.Empty()';
	}
	if (viewExprs.length === 1) {
		return viewExprs[0];
	}
	const lines = ['{', '\tvar __views = List[loom.View].New()'];
	for (const ve of viewExprs) {
		lines.push(`\t__views.Push(${ve})`);
	}
	lines.push('\tloom.Fragment(__views)');
	lines.push('}');
	return lines.join('\n');
}

export function compileLoomSfc(source, options = {}) {
	const filename = options.filename || 'app.loom';
	const defaultName = toPascalCase(path.basename(filename));
	const { scripts, template, styles } = extractBlocks(source);

	let componentName = options.componentName || defaultName;
	let componentParams = '';
	const moduleBlocks = [];
	const setupBlocks = [];

	const hasExplicitSetup = scripts.some((s) => Boolean(s.attrs.setup));
	for (const sc of scripts) {
		if (sc.attrs.name && typeof sc.attrs.name === 'string') {
			componentName = sc.attrs.name;
		}
		if (sc.attrs.props && typeof sc.attrs.props === 'string') {
			componentParams = sc.attrs.props.trim();
		} else if (sc.attrs.params && typeof sc.attrs.params === 'string') {
			componentParams = sc.attrs.params.trim();
		}
		if (sc.attrs.setup || !hasExplicitSetup) {
			const { moduleCode, setupCode } = splitModuleAndSetupLines(sc.content);
			if (moduleCode) moduleBlocks.push(moduleCode);
			if (setupCode) setupBlocks.push(setupCode);
		} else if (sc.content.trim()) {
			moduleBlocks.push(sc.content.trim());
		}
	}

	const hasScopedStyle = styles.some((st) => Boolean(st.attrs.scoped));
	const scopeHash = computeScopeHash(`${path.basename(filename)}\0${componentName}`);
	const scopeAttr = hasScopedStyle ? `data-v-${scopeHash}` : '';

	const allScriptCode = scripts.map((s) => s.content).join('\n');
	const astNodes = parseTemplateAst(template);
	const hasSlot = astContainsSlot(astNodes);
	if (hasSlot && !/\bchildren\s*:/.test(componentParams)) {
		componentParams = componentParams
			? `${componentParams}, children: List[loom.View]`
			: 'children: List[loom.View]';
	}

	const rootStmts = [];
	const ctx = { usesDom: false, scopeAttr, varCounter: 0 };
	const viewExpr = compileNodesToViewExpr(astNodes, allScriptCode, ctx, rootStmts);

	const combinedModule = moduleBlocks.join('\n\n').trim();
	const autoImports = [];
	if (!/^\s*import\s+loom\s*$/m.test(combinedModule)) {
		autoImports.push('import loom');
	}
	if (ctx.usesDom && !/^\s*import\s+web\.dom\s*$/m.test(combinedModule)) {
		autoImports.push('import web.dom');
	}

	const outLines = [];
	outLines.push(`// Generated by loomc.mjs from ${path.basename(filename)}. Do not edit directly.`);
	outLines.push('');
	for (const imp of autoImports) {
		outLines.push(imp);
	}
	if (combinedModule) {
		outLines.push(combinedModule);
	}
	outLines.push('');
	outLines.push(`pub fun ${componentName}(${componentParams}) -> loom.View {`);

	let styleId = `${componentName.toLowerCase()}-style`;
	for (let sIdx = 0; sIdx < styles.length; sIdx += 1) {
		const st = styles[sIdx];
		let css = st.content.trim();
		if (!css) continue;
		if (st.attrs.scoped && scopeAttr) {
			css = scopeCss(css, scopeAttr);
		}
		const id = typeof st.attrs.id === 'string'
			? st.attrs.id
			: (styles.length === 1 ? styleId : `${styleId}-${sIdx}`);
		styleId = id;
		outLines.push(`\tloom.InjectScopedStyle("${escapeLinString(id)}", "${escapeLinString(css)}")`);
	}

	for (const sb of setupBlocks) {
		for (const line of sb.split('\n')) {
			outLines.push(line.trim() === '' ? '' : `\t${line}`);
		}
	}

	if (rootStmts.length > 0) {
		outLines.push('');
		for (const st of rootStmts) {
			outLines.push(indentBlock(st, '\t'));
		}
	}

	const indentedView = indentBlock(viewExpr, '\t');
	outLines.push(indentedView);
	outLines.push('}');
	outLines.push('');

	return {
		code: outLines.join('\n'),
		componentName,
		styleId,
		scopeAttr,
	};
}

export function compileFile(loomFilePath, outFilePath) {
	const absIn = path.resolve(loomFilePath);
	const absOut = outFilePath ? path.resolve(outFilePath) : absIn.replace(/\.loom$/i, '.lin');
	const src = fs.readFileSync(absIn, 'utf8');
	const result = compileLoomSfc(src, { filename: path.basename(absIn) });
	fs.writeFileSync(absOut, result.code, 'utf8');
	return { input: absIn, output: absOut, ...result };
}

export function compileDirectory(dir) {
	const absDir = path.resolve(dir);
	const compiled = [];
	function walk(cur) {
		if (!fs.existsSync(cur)) return;
		for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
			if (entry.name === '.lin' || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') {
				continue;
			}
			const full = path.join(cur, entry.name);
			if (entry.isDirectory()) {
				walk(full);
			} else if (entry.isFile() && entry.name.endsWith('.loom')) {
				compiled.push(compileFile(full));
			}
		}
	}
	walk(absDir);
	return compiled;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
	const target = process.argv[2];
	if (!target) {
		console.error('Usage: node scripts/loomc.mjs <file.loom | directory> [--out <file.lin>]');
		process.exit(1);
	}
	let outPath = '';
	const outIdx = process.argv.indexOf('--out');
	if (outIdx !== -1 && process.argv[outIdx + 1]) {
		outPath = process.argv[outIdx + 1];
	}
	const absTarget = path.resolve(target);
	const stat = fs.statSync(absTarget);
	if (stat.isDirectory()) {
		const results = compileDirectory(absTarget);
		for (const r of results) {
			console.log(`[loomc] ${path.relative(process.cwd(), r.input)} -> ${path.relative(process.cwd(), r.output)} (${r.componentName})`);
		}
	} else {
		const r = compileFile(absTarget, outPath || undefined);
		console.log(`[loomc] ${path.relative(process.cwd(), r.input)} -> ${path.relative(process.cwd(), r.output)} (${r.componentName})`);
	}
}
