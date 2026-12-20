#!/usr/bin/env node
// Zero-dependency `.loom` Single-File Component (SFC) compiler for Loom.
// Compiles Vue 3 Vapor-style `<script>`, `<script setup>`, `<template>`, and `<style scoped>`
// blocks into idiomatic, zero-VDOM `.lin` source files.

import fs from 'node:fs';
import path from 'node:path';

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

function escapeLinString(str) {
	return str
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\r/g, '')
		.replace(/\n/g, '\\n')
		.replace(/\t/g, '\\t')
		.replace(/\$/g, '\\$');
}

function parseTagAttrs(raw) {
	const attrs = [];
	let i = 0;
	const n = raw.length;
	while (i < n) {
		while (i < n && /\s/.test(raw[i])) i += 1;
		if (i >= n) break;
		let nameStart = i;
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

	// Extract <template>...</template> using outermost tags so nested tags work.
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
			// Opening tag
			let j = i + 1;
			while (j < n && /[A-Za-z0-9_-]/.test(html[j])) j += 1;
			const tag = html.slice(i + 1, j).toLowerCase();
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
		// Text node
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

function splitInterpolations(text) {
	// Collapse leading/trailing newlines and indentation whitespace cleanly.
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
	return `(ev: dom.Event) => {\n\t\t_ = ev\n\t\t${expr}\n\t}`;
}

function compileElementToElExpr(node, allScriptCode, ctx, skipDirectives = false) {
	const base = TAG_HELPERS[node.tag] || `loom.Element("${escapeLinString(node.tag)}")`;
	const chains = [];
	const inputTypeAttr = node.attrs.find((a) => a.name === 'type');
	const isCheckbox = node.tag === 'input' && inputTypeAttr && inputTypeAttr.value.toLowerCase() === 'checkbox';

	for (const attr of node.attrs) {
		const { name, value, hasValue } = attr;
		if (skipDirectives && (name === 'v-if' || name === 'v-else' || name === 'v-for' || name === ':key')) {
			continue;
		}
		if (name === 'v-if' || name === 'v-else' || name === 'v-for' || name === ':key') {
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
				chains.push(`.DynAttrStr("${escapeLinString(attrName)}", () => "\${${value.trim()}}")`);
			}
			continue;
		}
		// Static attributes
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

	// Children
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
			const hasVFor = child.attrs.find((a) => a.name === 'v-for');
			const hasVIf = child.attrs.find((a) => a.name === 'v-if');
			if (hasVFor) {
				chains.push(`.Child(${compileVFor(child, hasVFor.value, allScriptCode, ctx)})`);
				continue;
			}
			if (hasVIf) {
				let elseNode = null;
				if (idx + 1 < kids.length && kids[idx + 1].type === 'element') {
					const nextHasElse = kids[idx + 1].attrs.find((a) => a.name === 'v-else');
					if (nextHasElse) {
						elseNode = kids[idx + 1];
						idx += 1;
					}
				}
				chains.push(`.Child(${compileVIf(child, hasVIf.value, elseNode, allScriptCode, ctx)})`);
				continue;
			}
			chains.push(`.ChildEl(${compileElementToElExpr(child, allScriptCode, ctx)})`);
		}
	}

	return base + chains.join('');
}

function compileVIf(node, condExpr, elseNode, allScriptCode, ctx) {
	const thenView = `${compileElementToElExpr(node, allScriptCode, ctx, true)}.Build()`;
	if (elseNode) {
		const elseView = `${compileElementToElExpr(elseNode, allScriptCode, ctx, true)}.Build()`;
		return `loom.Show(() => ${condExpr.trim()}, () => ${thenView}, () => ${elseView})`;
	}
	return `loom.ShowWhen(() => ${condExpr.trim()}, () => ${thenView})`;
}

function compileVFor(node, forExpr, allScriptCode, ctx) {
	const m = /^\s*(?:\(([^)]+)\)|([A-Za-z_][A-Za-z0-9_]*))\s+in\s+([\s\S]+)$/.exec(forExpr);
	if (!m) {
		throw new Error(`Invalid v-for expression: "${forExpr}" (expected "item in listExpr")`);
	}
	const rawParam = (m[1] || m[2]).trim();
	const listExpr = m[3].trim();
	const keyAttr = node.attrs.find((a) => a.name === ':key');
	const itemName = rawParam.split(':')[0].trim();
	const keyExpr = keyAttr ? keyAttr.value.trim() : itemName;
	const itemView = `${compileElementToElExpr(node, allScriptCode, ctx, true)}.Build()`;
	return `loom.For(() => ${listExpr}, (${rawParam}) => "\${${keyExpr}}", (${rawParam}) => ${itemView})`;
}

function compileNodesToViewExpr(nodes, allScriptCode, ctx) {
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
			const hasVFor = node.attrs.find((a) => a.name === 'v-for');
			const hasVIf = node.attrs.find((a) => a.name === 'v-if');
			if (hasVFor) {
				viewExprs.push(compileVFor(node, hasVFor.value, allScriptCode, ctx));
			} else if (hasVIf) {
				let elseNode = null;
				if (idx + 1 < nodes.length && nodes[idx + 1].type === 'element') {
					if (nodes[idx + 1].attrs.find((a) => a.name === 'v-else')) {
						elseNode = nodes[idx + 1];
						idx += 1;
					}
				}
				viewExprs.push(compileVIf(node, hasVIf.value, elseNode, allScriptCode, ctx));
			} else {
				viewExprs.push(`${compileElementToElExpr(node, allScriptCode, ctx)}.Build()`);
			}
		}
	}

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
		if (sc.attrs.params && typeof sc.attrs.params === 'string') {
			componentParams = sc.attrs.params;
		}
		if (sc.attrs.setup) {
			const { moduleCode, setupCode } = splitModuleAndSetupLines(sc.content);
			if (moduleCode) moduleBlocks.push(moduleCode);
			if (setupCode) setupBlocks.push(setupCode);
		} else if (!hasExplicitSetup) {
			const { moduleCode, setupCode } = splitModuleAndSetupLines(sc.content);
			if (moduleCode) moduleBlocks.push(moduleCode);
			if (setupCode) setupBlocks.push(setupCode);
		} else {
			if (sc.content.trim()) moduleBlocks.push(sc.content.trim());
		}
	}

	const allScriptCode = scripts.map((s) => s.content).join('\n');
	const astNodes = parseTemplateAst(template);
	const ctx = { usesDom: false };
	const viewExpr = compileNodesToViewExpr(astNodes, allScriptCode, ctx);

	const combinedModule = moduleBlocks.join('\n\n').trim();
	const autoImports = [];
	if (!/\bimport\s+loom\b/.test(combinedModule)) {
		autoImports.push('import loom');
	}
	if (ctx.usesDom && !/\bimport\s+web\.dom\b/.test(combinedModule)) {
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
		const css = st.content.trim();
		if (!css) continue;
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

	const indentedView = viewExpr
		.split('\n')
		.map((l) => `\t${l}`)
		.join('\n');
	outLines.push(indentedView);
	outLines.push('}');
	outLines.push('');

	return {
		code: outLines.join('\n'),
		componentName,
		styleId,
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

const isDirectRun =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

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
