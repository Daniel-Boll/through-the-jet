// node tools/build.mjs [--root dir]  -> <root>/dist/index.html (self-contained)
import { build } from 'esbuild'; import fs from 'fs'; import path from 'path';
const i = process.argv.indexOf('--root'), root = path.resolve(i > 0 ? process.argv[i + 1] : '.');
const r = await build({ entryPoints: [root + '/src/main.js'], bundle: true, minify: !process.argv.includes('--dev'), format: 'iife', target: 'es2022', write: false, logLevel: 'warning', legalComments: 'none', nodePaths: [path.resolve(import.meta.dirname, '../node_modules')] });
const js = r.outputFiles[0].text.replaceAll('</script', '<\\/script'), css = fs.readFileSync(root + '/src/ui/ui.css', 'utf8'), shell = fs.readFileSync(root + '/src/ui/shell.html', 'utf8');
const base = 'html,body{margin:0;height:100%;overflow:hidden;background:#05080a}#view{position:fixed;inset:0;width:100%;height:100%;display:block;outline:none;touch-action:none}';
const inner = `<title>Through the jet</title>\n<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='8' fill='%23070d0e'/%3E%3Cpath d='M8 34 56 20 37 35 56 44 35 41 28 56 24 40 8 34Z' fill='%2374e39a'/%3E%3C/svg%3E">\n<style>${base}${css}</style>\n${shell}\n<script>${js}</script>`;
fs.mkdirSync(root + '/dist', { recursive: true });
fs.writeFileSync(root + '/dist/index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>${inner}</body></html>`);
fs.writeFileSync(root + '/dist/artifact.html', inner);
console.log('built', root + '/dist/index.html', (js.length / 1024 | 0) + 'KB');
