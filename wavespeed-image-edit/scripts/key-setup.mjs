#!/usr/bin/env node
/**
 * Launch a minimal localhost webpage so users can paste & save their WaveSpeed API Key
 * into ~/.config/wavespeed (mode 0600) without touching the terminal.
 *
 * Zero external dependencies — Node.js 18+ only.
 * Never logs or echoes the API key value.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.resolve(__dirname, '..', 'key-setup.html');
const DEFAULT_KEY_FILE = path.join(os.homedir(), '.config', 'wavespeed');
const MAX_BODY_BYTES = 4096;
const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

function parseArgs(argv) {
  const opts = {
    keyFile: DEFAULT_KEY_FILE,
    open: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-open') {
      opts.open = false;
    } else if (a === '--key-file') {
      const val = argv[++i] || '';
      opts.keyFile = val.startsWith('~/') ? path.join(os.homedir(), val.slice(2)) : path.resolve(val);
    } else if (a === '-h' || a === '--help') {
      console.log(`Usage: key-setup.mjs [options]

Options:
  --key-file <path>   Target key config file (default: ~/.config/wavespeed)
  --no-open           Print the local URL without auto-opening a browser
  -h, --help          Show this help message
`);
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function hasValidKey(keyFile) {
  if (!existsSync(keyFile)) return false;
  try {
    const raw = readFileSync(keyFile, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^(?:export\s+)?WAVESPEED_API_KEY\s*=\s*(.+)$/);
      let val = m ? m[1].trim() : trimmed;
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1).trim();
      }
      if (val && !val.includes('你的Key') && val !== 'YOUR_WAVESPEED_API_KEY') {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function tokenEquals(provided, expected) {
  if (typeof provided !== 'string' || provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

function sendJson(res, status, obj) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function openBrowser(url) {
  const cmd =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'cmd'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Ignore open failures; URL is already printed to stdout.
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rawHtml = await fs.readFile(HTML_PATH, 'utf8');
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const injectedHtml = rawHtml.replace(
    '</head>',
    `  <script>window.__WAVESPEED_SETUP_TOKEN__ = ${JSON.stringify(sessionToken)};</script>\n</head>`
  );

  let expectedHost = '';
  let expectedOrigin = '';
  let idleTimer = null;

  const server = http.createServer(async (req, res) => {
    // Strict Host & Origin checks to prevent DNS rebinding and CSRF
    if (req.headers.host !== expectedHost) {
      sendJson(res, 403, { error: 'Invalid host' });
      return;
    }
    const origin = req.headers.origin;
    if (origin && origin !== expectedOrigin) {
      sendJson(res, 403, { error: 'Invalid origin' });
      return;
    }

    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && (urlPath === '/' || urlPath === '/index.html' || urlPath === '/key-setup.html')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(injectedHtml);
      return;
    }

    if (req.method === 'GET' && urlPath === '/api/status') {
      if (!tokenEquals(req.headers['x-setup-token'], sessionToken)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      sendJson(res, 200, {
        configured: hasValidKey(opts.keyFile),
        keyFile: opts.keyFile,
      });
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/save') {
      if (!tokenEquals(req.headers['x-setup-token'], sessionToken)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: '请求格式无效' });
        return;
      }

      const key = typeof body?.key === 'string' ? body.key.trim() : '';
      if (!key || /\s/.test(key) || key.length < 8) {
        sendJson(res, 400, { error: '请输入有效的 API Key（至少 8 位且不含空格或换行）' });
        return;
      }

      try {
        await fs.mkdir(path.dirname(opts.keyFile), { recursive: true, mode: 0o700 });
        const content =
          '# WaveSpeed AI API Key (https://wavespeed.ai/docs/get-started-api)\n' +
          `WAVESPEED_API_KEY=${key}\n`;
        await fs.writeFile(opts.keyFile, content, { encoding: 'utf8', mode: 0o600 });
        await fs.chmod(opts.keyFile, 0o600);
      } catch (err) {
        sendJson(res, 500, { error: `写入配置文件失败：${err.message}` });
        return;
      }

      sendJson(res, 200, { ok: true, keyFile: opts.keyFile });
      console.log(`KEY_SAVED:${opts.keyFile}`);

      clearTimeout(idleTimer);
      setTimeout(() => {
        server.close(() => process.exit(0));
      }, 1200).unref();
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  expectedHost = `127.0.0.1:${addr.port}`;
  expectedOrigin = `http://${expectedHost}`;
  const url = `${expectedOrigin}/`;

  console.log(`WaveSpeed Key setup page: ${url}`);
  if (opts.open) {
    openBrowser(url);
  }

  idleTimer = setTimeout(() => {
    console.error('Timed out waiting for API key input.');
    server.close(() => process.exit(1));
  }, IDLE_TIMEOUT_MS);
  idleTimer.unref();
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
