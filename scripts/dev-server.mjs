#!/usr/bin/env node
// Zero-dependency development server for Loom apps.
// Serves static files, injects SSE live-reload into HTML responses, and watches
// `.lin` files to automatically run `lin build --target js-none`.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { compileDirectory } from './loomc.mjs';

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.htm': 'text/html; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.map': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.wasm': 'application/wasm',
	'.txt': 'text/plain; charset=utf-8',
};

const LIVE_RELOAD_SNIPPET = `
<script>
(() => {
	if (window.__loomLiveReloadConnected) return;
	window.__loomLiveReloadConnected = true;
	const es = new EventSource('/__loom_reload');
	es.addEventListener('reload', () => { window.location.reload(); });
})();
</script>
`;

export function parseArgs(argv) {
	const opts = {
		root: process.cwd(),
		port: 5173,
		host: '127.0.0.1',
		entry: '',
		out: '',
		lin: process.env.LIN_BIN || 'lin',
		webBridge: '',
		watch: true,
		buildOnStart: false,
		sourcemap: true,
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--root' && argv[i + 1]) {
			opts.root = path.resolve(argv[++i]);
		} else if (arg === '--port' && argv[i + 1]) {
			opts.port = Number(argv[++i]);
		} else if (arg === '--host' && argv[i + 1]) {
			opts.host = argv[++i];
		} else if (arg === '--entry' && argv[i + 1]) {
			opts.entry = path.resolve(argv[++i]);
		} else if (arg === '--out' && argv[i + 1]) {
			opts.out = argv[++i];
		} else if (arg === '--lin' && argv[i + 1]) {
			opts.lin = argv[++i];
		} else if (arg === '--web-bridge' && argv[i + 1]) {
			opts.webBridge = path.resolve(argv[++i]);
		} else if (arg === '--no-watch') {
			opts.watch = false;
		} else if (arg === '--static') {
			opts.static = true;
		} else if (arg === '--no-sourcemap') {
			opts.sourcemap = false;
		} else if (arg === '--build') {
			opts.buildOnStart = true;
		}
	}

	if (!opts.entry) {
		opts.entry = opts.root;
	}
	return opts;
}

export function startDevServer(options = {}) {
	const root = path.resolve(options.root || process.cwd());
	const host = options.host || '127.0.0.1';
	const port = options.port ?? 5173;
	const entry = path.resolve(options.entry || root);
	const out = options.out || '';
	const linBin = options.lin || process.env.LIN_BIN || 'lin';
	const explicitWebBridge = options.webBridge ? path.resolve(options.webBridge) : '';
	const staticOnly = options.static === true;
	const enableWatch = !staticOnly && options.watch !== false;
	const enableSourcemap = options.sourcemap !== false;

	function resolveWebBridgePath() {
		if (explicitWebBridge && fs.existsSync(explicitWebBridge)) {
			return explicitWebBridge;
		}
		const bases = [entry, root];
		for (const base of bases) {
			let cur = base;
			for (let depth = 0; depth < 5; depth += 1) {
				// The local path dependency must win over a stale registry checkout.
				const manifest = path.join(cur, 'lin.toml');
				if (fs.existsSync(manifest)) {
					const source = fs.readFileSync(manifest, 'utf8');
					const localWeb = /^\s*web\s*=\s*\{\s*path\s*=\s*["']([^"']+)["']/m.exec(source);
					if (localWeb) {
						const bridge = path.resolve(cur, localWeb[1], 'bridge/lin-web.mjs');
						return fs.existsSync(bridge) ? bridge : '';
					}
				}
				const candidate = path.join(cur, '.lin', 'deps', 'web', 'bridge', 'lin-web.mjs');
				if (fs.existsSync(candidate)) {
					return candidate;
				}
				const parent = path.dirname(cur);
				if (parent === cur) break;
				cur = parent;
			}
		}
		return '';
	}

	const sseClients = new Set();
	let building = false;
	let pendingBuild = false;
	let debounceTimer = null;
	const watchers = [];

	function broadcast(eventName, data) {
		const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
		for (const res of sseClients) {
			try {
				res.write(payload);
			} catch {
				sseClients.delete(res);
			}
		}
	}

	function compileSfcFiles(reason) {
		try {
			const compiled = compileDirectory(entry);
			if (compiled.length > 0) {
				console.log(`[loom-dev] compiled ${compiled.length} .loom SFC(s) (${reason})`);
			}
			return true;
		} catch (err) {
			console.error(`[loom-dev] loomc error (${reason}): ${err.message}`);
			broadcast('error', { message: err.message });
			return false;
		}
	}

	function triggerBuild(reason) {
		if (!out) {
			broadcast('reload', { reason, ts: Date.now() });
			return;
		}
		if (building) {
			pendingBuild = true;
			return;
		}
		building = true;
		const args = ['build', '--target', 'js-none'];
		if (enableSourcemap) {
			args.push('--sourcemap');
		}
		args.push('-o', out);
		const child = spawn(linBin, args, {
			cwd: entry,
			stdio: 'pipe',
			env: process.env,
		});
		let stderr = '';
		child.stderr.on('data', (chunk) => {
			stderr += chunk.toString();
		});
		child.on('error', (err) => {
			building = false;
			console.error(`[loom-dev] build spawn error: ${err.message}`);
			broadcast('error', { message: err.message });
		});
		child.on('close', (code) => {
			building = false;
			if (code === 0) {
				console.log(`[loom-dev] rebuilt (${reason}) -> ${out}`);
				broadcast('reload', { reason, ts: Date.now() });
			} else {
				console.error(`[loom-dev] build failed (exit ${code}):\n${stderr}`);
				broadcast('error', { code, stderr });
			}
			if (pendingBuild) {
				pendingBuild = false;
				triggerBuild('queued');
			}
		});
	}

	function handleWatchEvent(relPath) {
		if (!relPath) return;
		const normalized = String(relPath).replace(/\\/g, '/');
		if (normalized.includes('.lin/') || normalized.includes('node_modules/') || normalized.includes('dist/') || normalized.includes('.git/')) {
			return;
		}
		if (
			normalized.endsWith('.loom') ||
			normalized.endsWith('.lin') ||
			normalized.endsWith('.html') ||
			normalized.endsWith('.css')
		) {
			clearTimeout(debounceTimer);
			debounceTimer = setTimeout(() => {
				if (normalized.endsWith('.loom')) {
					if (compileSfcFiles(normalized)) {
						triggerBuild(normalized);
					}
				} else if (normalized.endsWith('.lin')) {
					triggerBuild(normalized);
				} else {
					broadcast('reload', { reason: normalized, ts: Date.now() });
				}
			}, 120);
		}
	}

	function watchDirFallback(baseDir) {
		const queue = [baseDir];
		while (queue.length > 0) {
			const cur = queue.shift();
			try {
				const w = fs.watch(cur, (_eventType, filename) => {
					if (!filename) return;
					const rel = path.relative(baseDir, path.join(cur, String(filename)));
					handleWatchEvent(rel);
				});
				watchers.push(w);
			} catch {
				// Ignore unreadable subdirectories in fallback mode.
			}
			try {
				for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
					if (!ent.isDirectory()) continue;
					if (ent.name === '.lin' || ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') {
						continue;
					}
					queue.push(path.join(cur, ent.name));
				}
			} catch {
				// Ignore unreadable directories.
			}
		}
	}

	function watchDir(dir) {
		try {
			const watcher = fs.watch(dir, { recursive: true }, (_eventType, filename) => {
				handleWatchEvent(filename);
			});
			watchers.push(watcher);
		} catch {
			watchDirFallback(dir);
		}
	}

	const server = http.createServer((req, res) => {
		const url = new URL(req.url || '/', `http://${host}`);
		const pathname = decodeURIComponent(url.pathname);

		if (!staticOnly && pathname === '/__loom/lin-web.mjs') {
			const bridgePath = resolveWebBridgePath();
			if (!bridgePath) {
				res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end("lin-web.mjs not found. Run 'lin build --target js-none' first so .lin/deps/web/bridge/lin-web.mjs is installed.");
				return;
			}
			res.writeHead(200, {
				'Content-Type': 'application/javascript; charset=utf-8',
				'Cache-Control': 'no-store',
			});
			res.end(fs.readFileSync(bridgePath));
			return;
		}

		if (!staticOnly && pathname === '/__loom_reload') {
			res.writeHead(200, {
				'Content-Type': 'text/event-stream; charset=utf-8',
				'Cache-Control': 'no-cache',
				'Connection': 'keep-alive',
			});
			res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
			sseClients.add(res);
			req.on('close', () => {
				sseClients.delete(res);
			});
			return;
		}

		let relPath = pathname === '/' ? '/index.html' : pathname;
		let filePath = path.resolve(root, `.${relPath}`);
		if (!filePath.startsWith(root)) {
			res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Forbidden');
			return;
		}

		if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
			filePath = path.join(filePath, 'index.html');
		}

		if (!fs.existsSync(filePath)) {
			// SPA History API fallback: serve index.html for extensionless routes.
			const indexHtml = path.join(root, 'index.html');
			if (!path.extname(pathname) && fs.existsSync(indexHtml)) {
				filePath = indexHtml;
			} else {
				res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end('Not Found');
				return;
			}
		}

		const ext = path.extname(filePath).toLowerCase();
		const mime = MIME_TYPES[ext] || 'application/octet-stream';
		try {
			if (ext === '.html' || ext === '.htm') {
				let html = fs.readFileSync(filePath, 'utf8');
				if (!staticOnly && html.includes('</body>')) {
					html = html.replace('</body>', `${LIVE_RELOAD_SNIPPET}</body>`);
				} else if (!staticOnly) {
					html += LIVE_RELOAD_SNIPPET;
				}
				res.writeHead(200, {
					'Content-Type': mime,
					'Cache-Control': 'no-store',
				});
				res.end(html);
			} else {
				const buf = fs.readFileSync(filePath);
				res.writeHead(200, {
					'Content-Type': mime,
					'Cache-Control': 'no-store',
				});
				res.end(buf);
			}
		} catch (err) {
			res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end(`Internal Error: ${err.message}`);
		}
	});

	if (enableWatch) {
		watchDir(root);
		if (entry !== root) {
			watchDir(entry);
		}
	}

	if (!staticOnly && options.buildOnStart) {
		if (compileSfcFiles('startup') && out) {
			triggerBuild('startup');
		}
	} else if (!staticOnly) {
		compileSfcFiles('startup');
	}

	return new Promise((resolve, reject) => {
		server.on('error', reject);
		server.listen(port, host, () => {
			const addr = server.address();
			const actualPort = typeof addr === 'object' && addr ? addr.port : port;
			resolve({
				server,
				url: `http://${host}:${actualPort}`,
				port: actualPort,
				broadcast,
				close: () =>
					new Promise((resClose) => {
						clearTimeout(debounceTimer);
						for (const w of watchers) {
							try {
								w.close();
							} catch {}
						}
						for (const c of sseClients) {
							try {
								c.end();
							} catch {}
						}
						sseClients.clear();
						server.close(() => resClose());
					}),
			});
		});
	});
}

// Run as CLI when invoked directly.
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
	const opts = parseArgs(process.argv.slice(2));
	startDevServer(opts)
		.then((handle) => {
			console.log(`[loom-dev] serving ${opts.root} at ${handle.url}`);
			if (!opts.static) console.log(`[loom-dev] live reload SSE endpoint: ${handle.url}/__loom_reload`);
		})
		.catch((err) => {
			console.error(`[loom-dev] failed to start: ${err.message}`);
			process.exit(1);
		});
}
