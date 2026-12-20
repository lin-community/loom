#!/usr/bin/env node
// Zero-dependency project scaffolding CLI for Loom applications.
// Usage: node scripts/create-loom-app.mjs <target-dir> [--name <pkg>] [--loom-path <path>] [--web-path <path>]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileDirectory } from './loomc.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOOM_REPO_ROOT = path.resolve(__dirname, '..');
const TEMPLATE_DIR = path.join(LOOM_REPO_ROOT, 'templates', 'starter');

function normalizePkgName(raw) {
	const cleaned = raw
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, '_')
		.replace(/^_+|_+$/g, '');
	return cleaned || 'my_loom_app';
}

function toPosixPath(p) {
	return p.replace(/\\/g, '/');
}

export function createLoomApp(options) {
	const targetDir = path.resolve(options.targetDir);
	const pkgName = normalizePkgName(options.name || path.basename(targetDir));
	const loomPath = options.loomPath
		? toPosixPath(options.loomPath)
		: toPosixPath(path.relative(targetDir, LOOM_REPO_ROOT) || '.');
	const defaultWebAbs = path.resolve(LOOM_REPO_ROOT, '..', 'web');
	const webPath = options.webPath
		? toPosixPath(options.webPath)
		: toPosixPath(path.relative(targetDir, defaultWebAbs));
	const webBridgeUrl = options.webBridgeUrl || `${webPath}/bridge/lin-web.mjs`;

	const replacements = {
		'{{PKG_NAME}}': pkgName,
		'{{LOOM_PATH}}': loomPath,
		'{{WEB_PATH}}': webPath,
		'{{WEB_BRIDGE_URL}}': webBridgeUrl,
	};

	function copyTree(srcDir, dstDir) {
		fs.mkdirSync(dstDir, { recursive: true });
		for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
			const srcPath = path.join(srcDir, entry.name);
			const dstPath = path.join(dstDir, entry.name);
			if (entry.isDirectory()) {
				copyTree(srcPath, dstPath);
			} else if (entry.isFile()) {
				let content = fs.readFileSync(srcPath, 'utf8');
				for (const [token, val] of Object.entries(replacements)) {
					content = content.split(token).join(val);
				}
				fs.writeFileSync(dstPath, content, 'utf8');
			}
		}
	}

	copyTree(TEMPLATE_DIR, targetDir);
	const compiled = compileDirectory(targetDir);
	return { targetDir, pkgName, loomPath, webPath, compiled };
}

function parseCliArgs(argv) {
	const opts = { targetDir: '', name: '', loomPath: '', webPath: '', webBridgeUrl: '' };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--name' && argv[i + 1]) {
			opts.name = argv[++i];
		} else if (arg === '--loom-path' && argv[i + 1]) {
			opts.loomPath = argv[++i];
		} else if (arg === '--web-path' && argv[i + 1]) {
			opts.webPath = argv[++i];
		} else if (arg === '--web-bridge-url' && argv[i + 1]) {
			opts.webBridgeUrl = argv[++i];
		} else if (!arg.startsWith('-') && !opts.targetDir) {
			opts.targetDir = arg;
		}
	}
	return opts;
}

const isDirectRun =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isDirectRun) {
	const opts = parseCliArgs(process.argv.slice(2));
	if (!opts.targetDir) {
		console.error('Usage: node scripts/create-loom-app.mjs <dir> [--name <pkg>] [--loom-path <path>] [--web-path <path>]');
		process.exit(1);
	}
	const res = createLoomApp(opts);
	console.log(`Created Loom app "${res.pkgName}" at ${res.targetDir}`);
	console.log(`Pre-compiled ${res.compiled.length} .loom SFC file(s).`);
	console.log('');
	console.log('Next steps:');
	console.log(`  cd ${res.targetDir}`);
	console.log('  lin test --no-cache');
	console.log(`  lin build --target js-none -o dist/${res.pkgName}.mjs`);
	console.log(`  node ${path.join(LOOM_REPO_ROOT, 'scripts', 'dev-server.mjs')} --root . --entry . --out dist/${res.pkgName}.mjs --port 5173`);
}
