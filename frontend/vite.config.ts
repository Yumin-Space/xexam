import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { parseChangelog } from './src/domain/changelog.ts';
import { isStartKey, texts } from './src/i18n/texts.ts';

// In development, proxy /api to the backend. changeOrigin must be false: the backend compares Host with Origin,
// and rewriting Host makes write requests fail with 403 (verified in the audit). Open the dev page via localhost or 127.0.0.1.
const backend = process.env.XEXAM_BACKEND ?? 'http://127.0.0.1:8765';
// v0.8: /api/ai/ goes to the AI service (ai-service), after the xexamAiAuth() plugin below has checked the session
const aiBackend = process.env.XEXAM_AI_BACKEND ?? 'http://127.0.0.1:8766';
// One prefix for the plugin and the proxy entry (like Nginx's `location /api/ai/`): every request the AI proxy forwards has
// passed the plugin, so the AI service never sees a cookie or a client-sent identity. /api/ai without the slash (and
// /api/aiX) goes to the backend like any other /api path.
const AI_PREFIX = '/api/ai/';

/**
 * `xexamAiAuth()` (v0.8): the dev and preview servers do what Nginx's auth_request does in production, so the AI service
 * never sees a session cookie here either. For a request to /api/ai/*: a client-sent X-Xexam-Identity is dropped; the
 * backend's GET /internal/ai/auth checks the cookie and the Host / Origin guard (X-Original-Host / -Origin / -Method);
 * on 204 its signed X-Xexam-Identity is set and Cookie, Authorization and Cf-Access-Jwt-Assertion are removed before the
 * proxy forwards the request; on 401 / 403 the backend's answer is returned as it is; anything else is a 503 JSON
 * `ai.backendDown`. The middleware is added directly (not in a returned hook), so it runs before the proxy.
 */
function xexamAiAuth(): Plugin {
  const down = (res: ServerResponse): void => {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: '主服务暂时连不上，请稍后再试。', code: 'ai.backendDown' }));
  };
  const check = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void): void => {
    if (!(req.url ?? '').startsWith(AI_PREFIX)) {
      next();
      return;
    }
    delete req.headers['x-xexam-identity'];
    const headers: Record<string, string> = {
      'X-Original-Host': req.headers.host ?? '',
      'X-Original-Method': (req.method ?? 'GET').toUpperCase(),
    };
    if (typeof req.headers.cookie === 'string') headers.Cookie = req.headers.cookie;
    if (typeof req.headers.origin === 'string') headers['X-Original-Origin'] = req.headers.origin;
    fetch(`${backend}/internal/ai/auth`, { headers, redirect: 'manual', signal: AbortSignal.timeout(5000) }).then(async (r) => {
      const identity = r.headers.get('x-xexam-identity');
      if (r.status === 204 && identity) {
        req.headers['x-xexam-identity'] = identity;
        delete req.headers.cookie;
        delete req.headers.authorization;
        delete req.headers['cf-access-jwt-assertion'];
        next();
        return;
      }
      if (r.status === 401 || r.status === 403) {
        const body = await r.text();
        res.statusCode = r.status;
        res.setHeader('Content-Type', r.headers.get('content-type') ?? 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(body);
        return;
      }
      down(res);
    }).catch(() => down(res));
  };
  return {
    name: 'xexam-ai-service-auth',
    configureServer(server) {
      server.middlewares.use(check);
    },
    configurePreviewServer(server) {
      server.middlewares.use(check);
    },
  };
}

/**
 * `virtual:changelog/en`, `/zh`, `/ja`: the entries of one changelog, parsed at build time for the About page, which loads
 * only the one of the UI language. The changelog files are the single source of truth (CI checks their newest entry against
 * CODE_VERSION in VERSION). Paths are relative to the repository root: docs/en/changelog.md, docs/zh-CN/changelog.md,
 * docs/ja/changelog.md. The nginx image build copies them to the same places above the frontend sources (see nginx/Dockerfile).
 */
function changelog(): Plugin {
  const id = 'virtual:changelog/';
  const files: Readonly<Record<string, string>> = { en: 'docs/en/changelog.md', zh: 'docs/zh-CN/changelog.md', ja: 'docs/ja/changelog.md' };
  const path = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url));
  return {
    name: 'xexam-changelog',
    resolveId: (source) => (source.startsWith(id) && Object.hasOwn(files, source.slice(id.length)) ? '\0' + source : null),
    load(loadId) {
      const file = loadId.startsWith('\0' + id) ? files[loadId.slice(id.length + 1)] : undefined;
      if (file === undefined) return null;
      this.addWatchFile(path(file));
      const entries = parseChangelog(readFileSync(path(file), 'utf8'));
      if (!entries.length) this.error(`${file} has no changelog entries ("### vX.Y — date")`);
      return `export default ${JSON.stringify(entries)};`;
    },
  };
}

/**
 * `uiTexts()` (v3.8): one file per interface language instead of all three in the script. It puts another module in the place of
 * src/i18n/texts.ts: the start texts of every language, and a loader for the rest of each (`virtual:ui-texts/en`, `/zh`, `/ja`).
 * The catalogs belong to this configuration, so the dev server starts again by itself when a text changes.
 */
function uiTexts(): Plugin {
  const id = 'virtual:ui-texts';
  const langs = ['en', 'zh', 'ja'] as const;
  const part = (lang: (typeof langs)[number], start: boolean): string =>
    JSON.stringify(Object.fromEntries(Object.entries(texts[lang]).filter(([k]) => isStartKey(k) === start)));
  return {
    name: 'xexam-ui-texts',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './texts.ts' && importer && /\/src\/i18n\/index\.ts$/.test(importer.replaceAll('\\', '/').replace(/\?.*$/, ''))) return '\0' + id;
      return langs.some((l) => source === `${id}/${l}`) ? '\0' + source : null;
    },
    load(loadId) {
      if (loadId === '\0' + id) {
        return `export const texts = {${langs.map((l) => `${l}: ${part(l, true)}`).join(', ')}};\n`
          + `export const loaders = {${langs.map((l) => `${l}: () => import('${id}/${l}')`).join(', ')}};\n`;
      }
      const lang = langs.find((l) => loadId === `\0${id}/${l}`);
      return lang ? `export default ${part(lang, false)};` : null;
    },
  };
}

/**
 * `bootScript()` (v3.8): src/boot.js, which index.html runs before anything is painted, becomes /assets/boot-<hash>.js. Everything
 * waits for this script, so it must come out of the browser's cache without a question to the server; a changed one has another name.
 */
function bootScript(): Plugin {
  const from = '/src/boot.js';
  const source = readFileSync(fileURLToPath(new URL(`.${from}`, import.meta.url)), 'utf8');
  const fileName = `assets/boot-${createHash('sha256').update(source).digest('base64url').slice(0, 8)}.js`;
  return {
    name: 'xexam-boot-script',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const out = html.replace(`src="${from}"`, `src="/${fileName}"`);
        if (out === html) throw new Error(`index.html does not name ${from}`);
        return out;
      },
    },
  };
}

/** The modules main.ts reaches without an import(): what the start of the app needs */
let atStart: Set<string> | null = null;
function neededAtStart(id: string, info: (id: string) => { importedIds: readonly string[] } | null): boolean {
  if (!atStart) {
    atStart = new Set([fileURLToPath(new URL('./src/main.ts', import.meta.url)).replaceAll('\\', '/')]);
    for (const m of atStart) for (const next of info(m)?.importedIds ?? []) atStart.add(next);
  }
  return atStart.has(id);
}

export default defineConfig({
  plugins: [changelog(), uiTexts(), bootScript(), xexamAiAuth()],
  build: {
    target: ['es2020', 'safari15'],
    sourcemap: false,
    assetsInlineLimit: 0,
    // One stylesheet for all pages, also those that are fetched later: once a style file of a lazy page fails to load, Vite's
    // import() counts it as loaded, and the page would be drawn without its styles until the app is loaded again
    cssCodeSplit: false,
    // Everything the start needs in one file, as long as only it needs it at once: without this the bundler cuts it into three because the parts
    // that are fetched later (the drawings, the administrators' pages) use some of it too, and the style sheet has to wait between them
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: (id, ctx) => (neededAtStart(id, (m) => ctx.getModuleInfo(m)) ? 'app' : null) }] } },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // '/api/ai/' before '/api' (the first matching entry wins); `vite preview` uses these proxies too
    proxy: {
      [AI_PREFIX]: { target: aiBackend, changeOrigin: false },
      '/api': { target: backend, changeOrigin: false },
    },
  },
});
