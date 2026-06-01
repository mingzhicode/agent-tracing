/**
 * Post-build script: copies static assets to dist/ and sets permissions.
 */
import { cpSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DIST = join(ROOT, 'dist');
const SRC = join(ROOT, 'src');

// 1. Copy dashboard static files (HTML/CSS/JS)
cpSync(join(SRC, 'dashboard', 'public'), join(DIST, 'dashboard', 'public'), { recursive: true });

// 2. Copy hook scripts (.mts files that get deployed to ~/.agent-tracing/hooks/)
cpSync(join(SRC, 'hooks'), join(DIST, 'hooks'), { recursive: true });

// 3. Make the CLI entry point executable
chmodSync(join(DIST, 'index.js'), 0o755);

console.log('Post-build: copied static assets and set permissions.');
