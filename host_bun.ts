// El Host del núcleo (./core) para Bun: ficheros con fs, rutas de node:path y Bun.Transpiler.
import * as path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { setHost } from './core/host';

setHost({
  readText: (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } },
  readBytes: (p) => { try { return new Uint8Array(readFileSync(p)); } catch { return null; } },
  exists: (p) => existsSync(p),
  transform: (code, loader) => new Bun.Transpiler({ loader }).transformSync(code),
  path,
  libDirs: [path.join(import.meta.dir, 'core'), import.meta.dir, path.dirname(process.execPath)],   // core/libs, libs/, o libs/ junto a sporkc.exe
  sporkDir: import.meta.dir,
  cwd: process.cwd(),
  stderr: (s) => { process.stderr.write(s); },
});
