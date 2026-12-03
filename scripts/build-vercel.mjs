import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicSharedDir = path.join(rootDir, 'public', 'shared');

await mkdir(publicSharedDir, { recursive: true });
await copyFile(
  path.join(rootDir, 'shared', 'youtube-url.js'),
  path.join(publicSharedDir, 'youtube-url.js')
);
