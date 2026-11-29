/** The product version. One number for the core, the shell and the release. */
export const VERSION = '6.0.0';
/** The commit this build runs, stamped into release.json beside the program by the image or package build. */
import fs from 'node:fs';
import path from 'node:path';
export const RELEASE_SHA: string = (() => {
  for (const f of [path.resolve(import.meta.dir, '../../release.json'), path.join(path.dirname(process.execPath), 'release.json')])
    try { return JSON.parse(fs.readFileSync(f, 'utf8')).sha ?? 'unknown'; } catch { /* try the next place */ }
  return 'unknown';
})();
