// Fuente de spork-wasm.js. Se compila junto al compilador anterior (carpeta src/ del repositorio):
//   git checkout a235a0b -- src
//   git apply spork-bun/wasm_src.patch      (rangos ..=, `for` sin pisar variables; ya exporta main)
//   copiar este fichero a src/wasm_entry.ts
//   cd src && bun build ./wasm_entry.ts --target=bun --outfile=../spork-bun/spork-wasm.js
// Ayudante de sporkc para wasm: el compilador anterior de Spork (src/ en git) empaquetado.
//   bun spork-wasm.js html archivo.spk salida.json   app visual con wasm{}/wasmc{}: compila y deja {html, meta}
//   bun spork-wasm.js run  archivo.spk               módulos #@wasm y demás
// El .wasm queda en assets/ y wasm_out se borra al terminar bien.
import { compileVisual, ensureWasmPkg, copyWasmPkgTo, main } from './spork';
import { compileWasmc } from './spork_rs';
import { resolve, join, dirname, basename } from 'node:path';
import { writeFileSync, readFileSync, readdirSync, existsSync, statSync, mkdirSync, copyFileSync, rmSync, utimesSync } from 'node:fs';
import { homedir } from 'node:os';

const [mode, file, out] = process.argv.slice(2);
const abs = file ? resolve(file) : '';
const source = abs && existsSync(abs) ? readFileSync(abs, 'utf8') : '';
const dir = dirname(abs);
const wasmOut = join(dir, 'wasm_out');

// caché de Rust compartida y fuera del proyecto (wasmc{} no: ese compilador espera wasm_out/target)
if (!process.env.CARGO_TARGET_DIR && !/\bwasmc[ \t]*\{/.test(source) && /\b(wasm|rust)[ \t]*\{/.test(source))
  process.env.CARGO_TARGET_DIR = join(homedir(), '.spork', 'wasm-target');

/** El Rust del .spk (bloques wasm{} / wasmc{} / rust{} y @crate): solo si cambia hay que recompilar. */
function rustCode(src: string): string {
  const out: string[] = [];
  const re = /^[ \t]*(?:wasmc?\b|rust\b|@crate)[^\n{]*/gm;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let end = m.index + m[0].length;
    if (src[end] === '{') {
      for (let d = 0; end < src.length; end++) {
        if (src[end] === '{') d++;
        else if (src[end] === '}' && --d === 0) { end++; break; }
      }
    }
    out.push(src.slice(m.index, end).replace(/\r/g, ''));
    re.lastIndex = Math.max(end, m.index + 1);
  }
  return out.join('\n');
}

const name = basename(abs).replace(/\.spk$/, '');
const stamp = join(dir, 'assets', `${name}.wasm.hash`);
const hash = () => Bun.hash(rustCode(source)).toString(36);
const now = new Date();

/** Si el Rust no ha cambiado se aprovecha lo ya compilado, aunque el .spk sea más nuevo. */
function reuse(): void {
  const crate = name.replace(/-/g, '_');   // wasm-pack nombra así el paquete
  const pkg = [`${crate}.js`, `${crate}_bg.wasm`];
  const inAssets = pkg.map(f => join(dir, 'assets', f));
  const wasmc = [`${name}_wasmc.wasm`, `${name}_wasmc.wasm.json`].map(f => join(dir, f));
  const built = [...inAssets, ...wasmc].filter(f => existsSync(f));
  if (!built.length) return;
  // sin marca (compilado antes de existir): vale la fecha
  const same = existsSync(stamp) ? readFileSync(stamp, 'utf8') === hash()
    : built.every(f => statSync(f).mtimeMs >= statSync(abs).mtimeMs);
  if (!same) return;
  if (wasmc.every(f => existsSync(f))) for (const f of wasmc) utimesSync(f, now, now);
  if (!inAssets.every(f => existsSync(f))) return;
  mkdirSync(join(wasmOut, 'pkg'), { recursive: true });
  pkg.forEach((f, i) => {
    const to = join(wasmOut, 'pkg', f);
    copyFileSync(inAssets[i]!, to);
    utimesSync(to, now, now);
  });
  console.log('wasm sin cambios: no se recompila');
}

function remember(): void {
  if (existsSync(join(dir, 'assets'))) writeFileSync(stamp, hash());
}

const cleanup = () => { try { rmSync(wasmOut, { recursive: true, force: true }); } catch {} };

if (mode === 'html' && file && out) {
  process.env.SPORK_WASM_INLINE = '1';
  reuse();
  if (!await ensureWasmPkg(abs, source)) process.exit(1);
  const r = await compileVisual(abs);
  for (const w of r.warnings) console.error('aviso: ' + w);
  if (r.errors.length) { console.error(r.errors.join('\n')); process.exit(1); }
  // state_load { } usa las funciones del wasm: que espere a que cargue, y al cargar se repinta lo que las llama.
  const html = r.html
    .replace(/\(async\s*\(\)\s*=>\s*\{\s*try\s*\{(?=(?:(?!\(async)[\s\S])*?\[state_load\])/g, m => `${m}await window.__spkWasmReady;`)
    .replace('window.__spkWasmIsReady=true;', m => `${m}window.Spork&&Spork.refresh&&Spork.refresh();`);
  writeFileSync(out, JSON.stringify({ html, meta: r.meta, backend: r.backend }));
  remember();
  cleanup();
  process.exit(0);
}
if (mode === 'wasmc' && file) {   // fichero wasmc{}: .wasm puro (sin wasm-bindgen) en assets/
  const built = abs.replace(/\.spk$/i, '.wasm'), dest = join(dir, 'assets', basename(built));
  rmSync(built, { force: true });
  await compileWasmc(basename(abs), dir);
  if (!existsSync(built)) process.exit(1);
  mkdirSync(join(dir, 'assets'), { recursive: true });
  for (const ext of ['', '.json', '.js']) if (existsSync(built + ext)) { copyFileSync(built + ext, dest + ext); rmSync(built + ext); }
  console.log(dest);
  rmSync(join(dir, 'wasmc_out'), { recursive: true, force: true });
  cleanup();
  process.exit(0);
}
if (mode === 'pkg' && file && out) {
  reuse();
  if (!await ensureWasmPkg(abs, source)) process.exit(1);
  if (!copyWasmPkgTo(abs, source, join(dir, 'assets'))) { console.error('no se generó el paquete wasm'); process.exit(1); }
  const info = join(dir, 'assets', `${name}.pkg.json`), pkg = join(wasmOut, 'pkg');
  const wasm = readdirSync(pkg).find(f => f.endsWith('_bg.wasm'))!, js = wasm.replace(/_bg\.wasm$/, '.js'), dts = join(pkg, js.replace(/js$/, 'd.ts'));
  if (existsSync(dts)) {   // recién compilado: se apuntan las funciones y sus parámetros i64/u64
    const fns: Record<string, boolean[]> = {};
    for (const m of readFileSync(dts, 'utf8').matchAll(/^export function (\w+)\((.*?)\):/gm))
      if (m[1] !== 'initSync') fns[m[1]!] = m[2] ? m[2].split(',').map(p => /\bbigint\b/.test(p)) : [];
    writeFileSync(info, JSON.stringify({ js, wasm, fns }));
  }
  if (!existsSync(info)) { console.error(`falta ${info}: borra la carpeta assets y vuelve a ejecutar`); process.exit(1); }
  writeFileSync(out, readFileSync(info, 'utf8'));
  remember();
  cleanup();
  process.exit(0);
}
const rc = await main();
if (rc === 0) cleanup();
process.exit(rc);
