// Bundle only the public app, the hosted request handlers and the schema.
// The deployment checkout supplies .openai/hosting.json and the generated public icon set.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, cpSync } from 'node:fs';
import { extname } from 'node:path';
import { readIcons } from '../server/icons.js';

const text = (path) => readFileSync(path, 'utf8');
const output = 'dist/';
mkdirSync(output + 'server', { recursive: true });
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const files = {};
for (const filename of readdirSync('public', { recursive: true })) {
  const ext = extname(filename);
  if (!Object.hasOwn(types, ext)) continue;
  const binary = ext === '.woff2';
  files['/' + filename.replaceAll('\\', '/')] = [
    types[ext],
    readFileSync('public/' + filename, binary ? 'base64' : 'utf8'),
    binary,
  ];
}
files['/icons.svg'] ??= [types['.svg'], readIcons('./'), false];
files['/socket.io/socket.io.js'] = [types['.js'], text('hosting/client.js')];
const runtime = ['public/scoring.js', 'server/shared.js', 'server/central.js', 'hosting/live.js', 'hosting/worker.js']
  .map((p) =>
    text(p)
      .replace(/^import .*;$/gm, '')
      .replace(/^export /gm, '')
  )
  .join('\n');
writeFileSync(output + 'server/index.js', runtime + '\nexport default worker(' + JSON.stringify(files) + ');\n');
cpSync('hosting/drizzle', output + 'drizzle', { recursive: true });
if (existsSync('.openai/hosting.json')) {
  mkdirSync(output + '.openai', { recursive: true });
  cpSync('.openai/hosting.json', output + '.openai/hosting.json');
}
