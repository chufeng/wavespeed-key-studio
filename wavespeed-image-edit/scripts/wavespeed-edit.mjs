#!/usr/bin/env node
/**
 * WaveSpeed AI v3 API image edit / generation CLI (default: bytedance/seedream-v5.5/edit).
 * Zero external dependencies — requires Node.js 18+ built-in fetch/FormData/Blob.
 *
 * Key resolution order:
 *   1. process.env.WAVESPEED_API_KEY
 *   2. --key-file <path> or ~/.config/wavespeed
 */

import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL = 'bytedance/seedream-v5.5/edit';
const DEFAULT_KEY_FILE = path.join(os.homedir(), '.config', 'wavespeed');
const API_BASE = 'https://api.wavespeed.ai/api/v3';

function printHelp() {
  console.log(`Usage: wavespeed-edit.mjs [options]

Options:
  --check-key                Check whether WaveSpeed API key is configured
  --key-file <path>          Path to key config file (default: ~/.config/wavespeed)
  --model <id>               WaveSpeed v3 model ID (default: ${DEFAULT_MODEL})
  --image <path-or-url>      Input/reference image (repeatable, up to 10)
  --prompt <text>            Prompt text
  --prompt-file <path>       Read prompt text from UTF-8 file
  --aspect-ratio <ratio>     Aspect ratio (e.g. 3:4, 4:3, 1:1, 16:9)
  --resolution <tier>        Resolution tier: 1k | 1.5k | 2k | 3k (default: 2k)
  --size <W*H>               Explicit pixel size (for models using size, e.g. 1024*1024)
  --format <ext>             Output format: png | jpeg | webp (default: png)
  --background <mode>        Background mode: auto | transparent | opaque (default: auto)
  --out <path>               Output file path (default: ./wavespeed_output.<format>)
  --timeout <sec>            Max poll timeout in seconds (default: 180)
  --json                     Print final result metadata as JSON on the last line
  -h, --help                 Show this help message
`);
}

function parseArgs(argv) {
  const opts = {
    checkKey: false,
    keyFile: DEFAULT_KEY_FILE,
    model: DEFAULT_MODEL,
    images: [],
    prompt: '',
    promptFile: '',
    aspectRatio: '',
    resolution: '2k',
    size: '',
    format: 'png',
    background: 'auto',
    out: '',
    timeoutSec: 180,
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      printHelp();
      process.exit(0);
    } else if (a === '--check-key') {
      opts.checkKey = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--key-file') {
      opts.keyFile = expandHome(argv[++i]);
    } else if (a === '--model') {
      opts.model = argv[++i];
    } else if (a === '--image' || a === '-i') {
      opts.images.push(argv[++i]);
    } else if (a === '--prompt' || a === '-p') {
      opts.prompt = argv[++i];
    } else if (a === '--prompt-file') {
      opts.promptFile = expandHome(argv[++i]);
    } else if (a === '--aspect-ratio') {
      opts.aspectRatio = argv[++i];
    } else if (a === '--resolution') {
      opts.resolution = argv[++i];
    } else if (a === '--size') {
      opts.size = argv[++i];
    } else if (a === '--format') {
      opts.format = argv[++i];
    } else if (a === '--background') {
      opts.background = argv[++i];
    } else if (a === '--out' || a === '-o') {
      opts.out = expandHome(argv[++i]);
    } else if (a === '--timeout') {
      opts.timeoutSec = Number(argv[++i]) || 180;
    } else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function expandHome(p) {
  if (!p) return '';
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function parseKeyFromContent(raw) {
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const kvMatch = trimmed.match(/^(?:export\s+)?WAVESPEED_API_KEY\s*=\s*(.+)$/);
    let val = kvMatch ? kvMatch[1].trim() : trimmed;
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (val && !val.includes('你的Key') && val !== 'YOUR_WAVESPEED_API_KEY') {
      return val;
    }
  }
  return '';
}

function resolveApiKey(keyFile) {
  if (process.env.WAVESPEED_API_KEY && process.env.WAVESPEED_API_KEY.trim()) {
    return process.env.WAVESPEED_API_KEY.trim();
  }
  if (keyFile && existsSync(keyFile)) {
    const content = readFileSync(keyFile, 'utf8');
    return parseKeyFromContent(content);
  }
  return '';
}

function guessMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

async function uploadMedia(filePath, apiKey) {
  const resolved = expandHome(filePath);
  const buf = await fs.readFile(resolved);
  const filename = path.basename(resolved);
  const contentType = guessMimeType(resolved);

  // 1. Standard v3 ticket upload: POST /api/v3/media/uploads -> PUT binary
  const ticketRes = await fetch(`${API_BASE}/media/uploads`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      filename,
      size: buf.length,
      content_type: contentType,
    }),
  });

  if (ticketRes.ok) {
    const ticketJson = await ticketRes.json();
    const data = ticketJson.data || ticketJson;
    const uploadUrl = data?.upload?.url || data?.upload_url;
    const downloadUrl = data?.download_url || data?.url;
    const uploadHeaders = data?.upload?.headers || { 'content-type': contentType };
    if (uploadUrl && downloadUrl) {
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: uploadHeaders,
        body: buf,
      });
      if (!putRes.ok) {
        throw new Error(`Upload PUT failed (${putRes.status}): ${await putRes.text()}`);
      }
      return downloadUrl;
    }
  }

  // 2. Fallback: multipart upload to /api/v3/media/upload/binary
  const form = new FormData();
  form.append('file', new Blob([buf], { type: contentType }), filename);
  const binRes = await fetch(`${API_BASE}/media/upload/binary`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  const binText = await binRes.text();
  if (!binRes.ok) {
    throw new Error(`Media upload failed (${binRes.status}): ${binText}`);
  }
  const binJson = JSON.parse(binText);
  const url = binJson?.data?.download_url || binJson?.data?.url || binJson?.download_url || binJson?.url;
  if (!url) {
    throw new Error(`No download URL returned from upload API: ${binText}`);
  }
  return url;
}

function buildPayload(opts, imageUrls) {
  const m = opts.model.toLowerCase();
  const body = { prompt: opts.prompt };

  if (imageUrls.length > 0) {
    if (m.endsWith('/qwen-image/edit') && imageUrls.length === 1) {
      body.image = imageUrls[0];
    } else {
      body.images = imageUrls;
    }
  }

  if (m.includes('seedream-v5.5')) {
    if (opts.aspectRatio) body.aspect_ratio = opts.aspectRatio;
    if (opts.resolution) body.resolution = opts.resolution;
    if (opts.format) body.output_format = opts.format;
    if (opts.background) body.background = opts.background;
  } else if (m.includes('nano-banana')) {
    if (opts.aspectRatio) body.aspect_ratio = opts.aspectRatio;
    if (opts.resolution) body.resolution = opts.resolution;
    if (opts.format) body.output_format = opts.format;
  } else {
    if (opts.size) body.size = opts.size;
    if (opts.aspectRatio && !opts.size) body.aspect_ratio = opts.aspectRatio;
    if (opts.format) body.output_format = opts.format;
  }

  return body;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = resolveApiKey(opts.keyFile);

  if (opts.checkKey) {
    console.log(apiKey ? `KEY_SET:yes (${opts.keyFile})` : `KEY_SET:no (${opts.keyFile})`);
    process.exit(apiKey ? 0 : 1);
  }

  if (!apiKey) {
    console.error(`WaveSpeed API key not found. Run "node ${path.join(__dirname, 'key-setup.mjs')}" (or open key-setup.html) to save it into ${opts.keyFile}.`);
    process.exit(1);
  }

  if (opts.promptFile) {
    opts.prompt = (await fs.readFile(opts.promptFile, 'utf8')).trim();
  }
  if (!opts.prompt) {
    console.error('Missing required --prompt or --prompt-file');
    process.exit(2);
  }

  const outPath = opts.out || path.resolve(`wavespeed_output.${opts.format || 'png'}`);

  // Upload any local image paths
  const imageUrls = [];
  for (let i = 0; i < opts.images.length; i++) {
    const src = opts.images[i];
    if (/^https?:\/\//i.test(src)) {
      imageUrls.push(src);
      console.log(`Image ${i + 1} (URL): ${src}`);
    } else {
      console.log(`Uploading image ${i + 1}: ${src}`);
      const url = await uploadMedia(src, apiKey);
      imageUrls.push(url);
      console.log(`Image ${i + 1} uploaded: ${url}`);
    }
  }

  const payload = buildPayload(opts, imageUrls);
  const resolvedModel =
    imageUrls.length === 0 && opts.model === 'bytedance/seedream-v5.5/edit'
      ? 'bytedance/seedream-v5.5'
      : opts.model;
  const endpoint = `${API_BASE}/${resolvedModel}`;
  console.log(`Submitting task to ${endpoint} ...`);

  const submitRes = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const submitText = await submitRes.text();
  if (!submitRes.ok) {
    console.error(`Submit failed (HTTP ${submitRes.status}): ${submitText}`);
    process.exit(1);
  }

  const submitJson = JSON.parse(submitText);
  const data = submitJson.data || submitJson;
  const taskId = data.id || data.task_id;
  const pollUrl = data?.urls?.get || `${API_BASE}/predictions/${taskId}/result`;
  console.log(`Task submitted: ${taskId}`);

  let status = data.status;
  let outputs = data.outputs || [];
  let lastData = data;
  const deadline = Date.now() + opts.timeoutSec * 1000;

  while (status !== 'completed' && status !== 'failed' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2500));
    const pollRes = await fetch(pollUrl, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const pollText = await pollRes.text();
    if (!pollRes.ok) {
      console.error(`Poll failed (HTTP ${pollRes.status}): ${pollText}`);
      process.exit(1);
    }
    const pollJson = JSON.parse(pollText);
    lastData = pollJson.data || pollJson;
    status = lastData.status;
    outputs = lastData.outputs || [];
    console.log(`Status: ${status}`);
  }

  if (status === 'failed') {
    console.error(`Task failed (code=${lastData.code ?? 'unknown'}): ${lastData.error || JSON.stringify(lastData)}`);
    process.exit(1);
  }
  if (status !== 'completed' || !outputs.length) {
    console.error(`Task did not complete with outputs (status=${status})`);
    process.exit(1);
  }

  await fs.mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
  const savedFiles = [];
  for (let i = 0; i < outputs.length; i++) {
    const outUrl = outputs[i];
    const targetPath =
      outputs.length === 1
        ? outPath
        : outPath.replace(/(\.[^.]+)?$/, `_${i + 1}$1`);
    const dlRes = await fetch(outUrl);
    if (!dlRes.ok) {
      throw new Error(`Download failed (HTTP ${dlRes.status}) for ${outUrl}`);
    }
    const buf = Buffer.from(await dlRes.arrayBuffer());
    await fs.writeFile(targetPath, buf);
    savedFiles.push(targetPath);
    console.log(`Saved: ${targetPath} (${buf.length} bytes)`);
  }

  if (opts.json) {
    console.log(
      JSON.stringify({
        taskId,
        model: resolvedModel,
        status,
        outputs,
        savedFiles,
      })
    );
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
