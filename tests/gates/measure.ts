/** Measures the repository the way the budget gate counts it: plain files, lines as `wc -l` would. */
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dir, '../..');
export const BUDGET = JSON.parse(fs.readFileSync(path.join(ROOT, 'BUDGET.json'), 'utf8'));

export function files(dir: string, match = /\.(ts|js|mjs|cjs)$/): string[] {
  const root = path.join(ROOT, dir);
  if (!fs.existsSync(root)) return [];
  return (fs.readdirSync(root, {recursive: true}) as string[])
    .map(f => path.join(root, f))
    .filter(f => fs.statSync(f).isFile() && match.test(f))
    .sort();
}
export function lineCount(file: string): number {
  const text = fs.readFileSync(file, 'utf8');
  return text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}
export const lines = (list: string[]) => list.reduce((n, f) => n + lineCount(f), 0);
export const bytes = (list: string[]) => list.reduce((n, f) => n + fs.statSync(f).size, 0);
export const read = (file: string) => fs.readFileSync(file, 'utf8');
export const rel = (file: string) => path.relative(ROOT, file);
/** Static import specifiers of a source file, `import x from`, `export … from` and `import('…')`. */
export function imports(file: string): string[] {
  const out: string[] = [];
  for (const m of read(file).matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) out.push(m[1]!);
  return out;
}
