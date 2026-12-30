#!/usr/bin/env bun
// spork-bun — transpilador de Spork (.spk) a JavaScript para Bun.
//   bun spork.ts build archivo.spk [-o salida.js]   genera el .js
//   bun spork.ts run   archivo.spk [argumentos…]    genera el .js junto al .spk y lo ejecuta
//   bun spork.ts archivo.spk [argumentos…]          igual que run
import './host_bun';
import { dlopen, FFIType, suffix } from 'bun:ffi';
import { resolve, dirname, basename, join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync, cpSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { genPwa, WS_PLACEHOLDER } from './core/emitter_web';
import { tmpdir } from 'node:os';
import { load, detectTarget, isVisual, compileVisual } from './core/spork_core';
import { emitJs } from './core/emitter_js';
import { setAssets } from './core/assets';
import sporkJs from './core/libs/assets/spork.js' with { type: 'text' };
import sporkCss from './core/libs/assets/spork.css' with { type: 'text' };
// El runtime de interfaz (estado, botones, estilos) que se incrusta en cada .html.
setAssets({ sporkJs: sporkJs as unknown as string, sporkCss: sporkCss as unknown as string });

const MARK = '// generado por spork-bun';
const VERSION = '0.1.0';
const USO = `uso:
  bun spork.ts run   archivo.spk [argumentos…]
  bun spork.ts build archivo.spk [-o salida.js]`;

function die(msg: string): never { console.error(msg); process.exit(1); }

function compile(file: string, wasmPkg?: any): string {
  const source = readFileSync(file, 'utf8');
  const errors: string[] = [], warnings: string[] = [];
  const body = load(file, new Set([file]), errors, warnings, false);
  const r = errors.length ? null : emitJs({ type: 'Program', body } as any, { cwd: dirname(file), wasmPkg });
  for (const w of [...warnings, ...(r?.warnings ?? [])]) console.error('aviso: ' + w);
  const all = [...errors, ...(r?.errors ?? [])];
  if (all.length || !r) die(`errores en ${basename(file)}:\n  ` + all.join('\n  '));
  return `${MARK} desde ${basename(file)} — no editar\n${r.code}\n`;
}

/** import "web" (y demás apps visuales): un .html autónomo en vez de un .js. */
function compilePage(file: string) {
  let r: ReturnType<typeof compileVisual>;
  try { r = compileVisual(file); } catch (e) { die(`errores en ${basename(file)}:\n  ` + (e as Error).message); }
  for (const w of r.warnings) console.error('aviso: ' + w);
  if (r.errors.length) die(`errores en ${basename(file)}:\n  ` + r.errors.join('\n  '));
  return { html: `${r.html}\n<!-- generado por spork-bun desde ${basename(file)} -->\n`, meta: r.meta, backend: r.backend as string | null };
}

/** Icono de la ventana: el de `# @icon` o, si no, <nombre>.ico/.png o icon.ico/.png junto al .spk. */
function findIcon(file: string, fromMeta: string): string | undefined {
  const dir = dirname(file), name = basename(file).replace(/\.spk$/i, '');
  return [fromMeta, `${name}.ico`, `${name}.png`, 'icon.ico', 'icon.png'].find(f => f && existsSync(resolve(dir, f)));
}

/** Abre la ventana con spkui.dll dentro de este proceso y espera a que se cierre.
 *  null = no se puede usar la librería (no está o no carga). Se busca en SPKUI_DLL y junto a sporkc.exe. */
function openWindow(html: string, config: { title: string; width: number; height: number; dir: string; icon?: string }): number | null {
  const name = process.platform === 'win32' ? `spkui.${suffix}` : `libspkui.${suffix}`;
  const path = process.env.SPKUI_DLL || join(dirname(process.execPath), name);
  if (!existsSync(path)) return null;
  const cstr = (t: string) => Buffer.from(t + '\0', 'utf8');
  try {
    const lib = dlopen(path, {
      spkui_run_window: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    });
    return Number(lib.symbols.spkui_run_window(cstr(html), cstr(JSON.stringify(config))));
  } catch (e) {
    console.error(`aviso: no se pudo usar ${path}: ` + (e as Error).message);
    return null;
  }
}

/** Sin spkui.dll: spk.exe (junto a sporkc.exe o en el PATH) y, sin él, el navegador. */
function open(page: string): string[] {
  const beside = join(dirname(process.execPath), 'spk.exe');
  const spk = existsSync(beside) ? beside : Bun.which('spk');
  if (spk) return [spk, page];
  return process.platform === 'win32' ? ['cmd', '/c', 'start', '', page] : ['xdg-open', page];
}

/** wasm{} / wasmc{} dentro del .spk, o un módulo #@wasm: hay que compilar Rust, y eso lo hace spork-wasm.js. */
function wasmKind(source: string): 'inline' | 'module' | null {
  if (/^#[ \t]*@wasm(-spk)?\b/m.test(source)) return 'module';
  const code = source.replace(/^[ \t]*#.*$/gm, '');
  return /^[ \t]*wasmc?[ \t]*\{(?![ \t]*use\b)/m.test(code) ? 'inline' : null;
}

/** Ejecuta spork-wasm.js (junto a sporkc.exe o junto a spork.ts) con el bun del PATH. */
async function wasmHelper(...args: string[]): Promise<number> {
  // Va aparte del exe: se busca listando la carpeta (con existsSync el compilador pide meterlo dentro, y bun necesita el fichero en disco).
  const helper = [dirname(process.execPath), import.meta.dir].filter(d => existsSync(d) && readdirSync(d).includes('spork-wasm.js')).map(d => join(d, 'spork-wasm.js'))[0];
  if (!helper) die('para wasm falta spork-wasm.js junto a sporkc.exe');
  const bun = Bun.which('bun') ?? die('para wasm hace falta bun en el PATH');
  return await Bun.spawn([bun, helper, ...args], { stdio: ['inherit', 'inherit', 'inherit'] }).exited;
}

/** wasm{} de consola: compila (o reutiliza) el paquete en assets/ y devuelve sus ficheros y funciones. */
async function wasmPackage(file: string) {
  const tmp = join(tmpdir(), `spork_pkg_${process.pid}.json`);
  const rc = await wasmHelper('pkg', file, tmp);
  if (rc !== 0 || !existsSync(tmp)) process.exit(rc || 1);
  const pkg = JSON.parse(readFileSync(tmp, 'utf8'));
  rmSync(tmp, { force: true });
  return pkg;
}

/** La página de una app con wasm{}: la compila el ayudante y la devuelve en un fichero temporal. */
async function wasmPage(file: string): Promise<ReturnType<typeof compilePage>> {
  const tmp = join(tmpdir(), `sporkc-${process.pid}.json`);
  const rc = await wasmHelper('html', file, tmp);
  if (rc !== 0) process.exit(rc);
  const r = JSON.parse(readFileSync(tmp, 'utf8')) as ReturnType<typeof compilePage>;
  rmSync(tmp, { force: true });
  r.html = `${r.html}\n<!-- generado por spork-bun desde ${basename(file)} -->\n`;
  return r;
}

/** <nombre>_server.ts: el navegador no carga wasm desde file://, así que la página se sirve por http. */
function writeServer(file: string, htmlPath: string, out = file.replace(/\.spk$/i, '') + '_server.ts', port = 3100): void {
  if (existsSync(out) && !/^\/\/ generado por spork/i.test(readFileSync(out, 'utf8'))) return;   // es tuyo: no se toca
  writeFileSync(out, `// generado por spork-bun: sirve ${basename(htmlPath)} y su wasm de assets/
// Uso: bun ${basename(out)} [puerto] [--no-open] [--android]
import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const dir = import.meta.dir;
const wanted = Number(process.argv.slice(2).find(a => /^\\d+$/.test(a)) ?? ${port});

async function handler(req: Request): Promise<Response> {
  const path = decodeURIComponent(new URL(req.url).pathname);
  const file = resolve(join(dir, path === '/' ? ${JSON.stringify(basename(htmlPath))} : path));
  if (file.startsWith(dir + sep) && await Bun.file(file).exists()) return new Response(Bun.file(file));
  return new Response('no encontrado', { status: 404 });
}

let server: ReturnType<typeof Bun.serve> | undefined;
for (let port = wanted; !server && port < wanted + 20; port++) {
  try { server = Bun.serve({ hostname: '127.0.0.1', port, fetch: handler }); } catch { /* ocupado: se prueba el siguiente */ }
}
if (!server) throw new Error('no hay ningún puerto libre desde ' + wanted);
const url = 'http://localhost:' + server.port;
console.log(url);
if (process.argv.includes('--android')) android(server.port!);
else if (!process.argv.includes('--no-open'))
  Bun.spawn(process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]);

/** Con el móvil por USB (o el emulador): adb reverse y abre la app en su Chrome. */
function android(port: number): void {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const sdks = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    process.env.HOME && join(process.env.HOME, 'Android', 'Sdk')];
  const adb = Bun.which('adb') ?? sdks.map(d => d ? join(d, 'platform-tools', exe) : '').find(f => f && existsSync(f));
  if (!adb) return console.error('No encuentro adb: instala las platform-tools de Android o define ANDROID_HOME');
  const run = (...args: string[]) => Bun.spawnSync([adb, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const devices = run('devices').stdout.toString().split('\\n').map(l => l.trim().split('\\t')).filter(c => c[1] === 'device').map(c => c[0]!);
  if (!devices.length) return console.error('No hay móvil ni emulador: conéctalo con la depuración USB activada y vuelve a ejecutar');
  const address = 'http://localhost:' + port;
  for (const id of devices) {
    const rev = run('-s', id, 'reverse', 'tcp:' + port, 'tcp:' + port);
    if (rev.exitCode !== 0) { console.error(id + ': ' + rev.stderr.toString().trim()); continue; }
    const view = ['-s', id, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', address];
    const chrome = run(...view, 'com.android.chrome');
    if (chrome.exitCode !== 0 || /Error/.test(chrome.stdout.toString() + chrome.stderr.toString())) run(...view);
    console.log(id + ': abierta. En Chrome: menú ⋮ → Añadir a pantalla de inicio → Instalar');
  }
}
`);
}

/** PNG cuadrado de un color: sin icono propio el navegador no ofrece instalar la PWA. */
function solidPng(size: number, color: string): Buffer {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color)?.[1] ?? '6200ee';
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) row.set(rgb, 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let c = 0xffffffff;
    for (const b of body) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
    const len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

function pagePath(file: string, ext: string): string {
  const name = basename(file).replace(/\.spk$/i, '');
  return join(dirname(file), `${name}_${ext}`, `${name}.${ext}`);
}

/** Las carpetas de recursos van con la página, igual que hace spk. */
function copyProgramAssets(file: string, dest: string): void {
  if (resolve(dest) === dirname(file)) return;
  for (const sub of ['assets', 'img', 'sound', 'snd']) {
    const from = join(dirname(file), sub);
    if (existsSync(from)) cpSync(from, join(dest, sub), { recursive: true });
  }
}

// «single»: el código que, dentro de la página, cambia cada ruta de un recurso por su data: URL.
const SINGLE_RUNTIME = String.raw`(function(A){
  var base = location.href.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
  function r(u) {
    if (typeof u !== 'string' && !(u instanceof URL)) return u;
    var k = String(u);
    if (k.slice(0, 5) === 'data:' || k.slice(0, 5) === 'blob:') return u;
    if (k.indexOf(base) === 0) k = k.slice(base.length);
    k = k.replace(/[?#].*$/, '').replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    try { k = decodeURIComponent(k); } catch (e) {}
    return Object.prototype.hasOwnProperty.call(A, k) ? A[k] : u;
  }
  [[window.HTMLImageElement, 'src'], [window.HTMLMediaElement, 'src'], [window.HTMLSourceElement, 'src'], [window.HTMLVideoElement, 'poster']].forEach(function (x) {
    var d = x[0] && Object.getOwnPropertyDescriptor(x[0].prototype, x[1]);
    if (d && d.set) Object.defineProperty(x[0].prototype, x[1], { configurable: true, enumerable: true, get: d.get, set: function (v) { d.set.call(this, r(v)); } });
  });
  var sa = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (n, v) { return sa.call(this, n, n === 'src' || n === 'poster' ? r(v) : v); };
  var Au = window.Audio;
  if (Au) { window.Audio = function (u) { return u === undefined ? new Au() : new Au(r(u)); }; window.Audio.prototype = Au.prototype; }
  var f = window.fetch;
  if (f) window.fetch = function (u, o) { return f.call(window, r(u), o); };
  var op = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) { var a = Array.prototype.slice.call(arguments); a[1] = r(u); return op.apply(this, a); };
  // lo que entra como HTML (<img src="assets/...">) no pasa por los setters
  function fix(e) {
    if (e.nodeType !== 1) return;
    var l = [e].concat(Array.prototype.slice.call(e.querySelectorAll('[src],[poster]')));
    l.forEach(function (n) {
      if (n.tagName === 'SCRIPT') return;
      ['src', 'poster'].forEach(function (a) { var v = n.getAttribute(a); if (v && r(v) !== v) sa.call(n, a, r(v)); });
    });
  }
  new MutationObserver(function (m) { m.forEach(function (x) { if (x.type === 'attributes') fix(x.target); else x.addedNodes.forEach(fix); }); })
    .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'poster'] });
  fix(document.documentElement);
})`;

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
  json: 'application/json', txt: 'text/plain', csv: 'text/csv', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
};

/** «single» (como en spk): assets/, img/, sound/ y snd/ viajan dentro de la página, en base64. */
function embedAssets(file: string, html: string): string {
  const assets: Record<string, string> = {};
  let total = 0;
  for (const sub of ['assets', 'img', 'sound', 'snd']) {
    const root = join(dirname(file), sub);
    if (!existsSync(root)) continue;
    for (const f of readdirSync(root, { recursive: true }) as string[]) {
      const path = join(root, f);
      if (!statSync(path).isFile()) continue;
      const data = readFileSync(path);
      total += data.length;
      const type = MIME[f.slice(f.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';
      assets[`${sub}/${f.replace(/\\/g, '/')}`] = `data:${type};base64,${data.toString('base64')}`;
    }
  }
  const n = Object.keys(assets).length;
  if (!n) return html;
  console.error(`archivo único: ${n} recursos incrustados (${(total * 4 / 3 / 1048576).toFixed(1)} MB en base64)`);
  // url(assets/…) en estilos: se cambia aquí, el navegador no deja interceptarlo
  html = html.replace(/url\((["']?)(?:\.\/)?((?:assets|img|sound|snd)\/[^"')]+)\1\)/g, (all, q, k) => assets[k] ? `url(${q}${assets[k]}${q})` : all);
  const tag = `<script>${SINGLE_RUNTIME}(${JSON.stringify(assets).replace(/<\//g, '<\\/')});</script>\n`;
  // lo primero de <head>, para que esté antes que cualquier elemento o script
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, h => `${h}\n${tag}`) : tag + html;
}

/** #@pwa: carpeta <nombre>_pwa/ con index.html, manifest.json, sw.js, icono, assets/ (wasm incluido) y server.ts. */
function writePwa(file: string, page: ReturnType<typeof compilePage>): string {
  const dir = file.replace(/\.spk$/i, '') + '_pwa';
  mkdirSync(dir, { recursive: true });
  const assets = join(dirname(file), 'assets');
  if (existsSync(assets)) cpSync(assets, join(dir, 'assets'), { recursive: true });
  const cached = existsSync(join(dir, 'assets'))
    ? (readdirSync(join(dir, 'assets'), { recursive: true }) as string[])
        .filter(f => statSync(join(dir, 'assets', f)).isFile())
        .map(f => 'assets/' + f.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/'))
    : [];
  const icon = findIcon(file, page.meta.icon);
  if (icon && /\.png$/i.test(icon)) copyFileSync(resolve(dirname(file), icon), join(dir, 'icon.png'));
  else writeFileSync(join(dir, 'icon.png'), solidPng(512, page.meta.color));
  let html = page.html;
  if (!html.includes('<!--HEAD-->')) html = html.replace('</head>', '<!--HEAD--></head>');
  const files = genPwa(html, page.meta, true, cached);
  // la versión de la caché cambia con el contenido: si no, el móvil se queda con la app anterior
  const version = Bun.hash(files['index.html']! + cached.map(f => statSync(join(dir, decodeURIComponent(f))).mtimeMs).join()).toString(36);
  files['sw.js'] = files['sw.js']!.replace(/^const CACHE = '([^']*)'/, `const CACHE = '$1-${version}'`);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  writeServer(file, join(dir, 'index.html'), join(dir, 'server.ts'), 3100 + Number(Bun.hash(page.meta.title) % 800n));
  return dir;
}

/** Escribe <nombre>.backend.ts (bun{} / python{}). Se cierra solo si desaparece el sporkc que lo arrancó. */
function writeBackend(file: string, code: string, port: number): string {
  const out = file.replace(/\.spk$/i, '') + '.backend.ts';
  if (existsSync(out) && !readFileSync(out, 'utf8').startsWith('// backend generado por spork'))
    die(`${out} ya existe y no lo generó spork-bun: no lo sobrescribo`);
  writeFileSync(out, code.replace('Bun.env.SPORK_WS_PORT ?? 0', `Bun.env.SPORK_WS_PORT ?? ${port}`)
    + `\nif (Bun.env.SPORK_PARENT) setInterval(() => { try { process.kill(Number(Bun.env.SPORK_PARENT), 0); } catch { process.exit(0); } }, 1000);\n`);
  return out;
}

/** Puerto libre elegido aquí, para escribirlo en la página antes de abrirla. */
function freePort(): number {
  const s = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const port = s.port;
  s.stop(true);
  return port;
}

/** Arranca el backend y espera a que escuche. --install=fallback: los paquetes npm que falten se bajan solos. */
async function startBackend(script: string, port: number) {
  const bun = Bun.which('bun') ?? die('para bun{} / python{} hace falta bun en el PATH');
  const child = Bun.spawn([bun, '--install=fallback', script], {
    cwd: dirname(script), stdio: ['inherit', 'inherit', 'inherit'],
    env: { ...process.env, SPORK_WS_PORT: String(port), SPORK_PARENT: String(process.pid) },
  });
  for (let i = 0; i < 1200; i++) {
    if (child.exitCode !== null) die('el backend se cerró al arrancar');
    try { (await Bun.connect({ hostname: '127.0.0.1', port, socket: { data() {} } })).end(); return child; }
    catch { await Bun.sleep(100); }
  }
  child.kill();
  return die('el backend no ha arrancado en 2 minutos');
}

/** No pisa un .js escrito a mano: solo sobrescribe los que generó spork-bun. */
function save(out: string, code: string): void {
  if (existsSync(out) && !readFileSync(out, 'utf8').startsWith(MARK))
    die(`${out} ya existe y no lo generó spork-bun: no lo sobrescribo (usa -o)`);
  writeFileSync(out, code);
}

const args = process.argv.slice(2);
if (args[0] === '--version' || args[0] === '-V') { console.log('sporkc ' + VERSION); process.exit(0); }
const cmd = args[0] === 'build' || args[0] === 'run' ? args.shift()! : 'run';
const input = args.shift() ?? die(USO);
const file = resolve(input);
if (!/\.spk$/i.test(file)) die('se esperaba un archivo .spk\n' + USO);
if (!existsSync(file)) die('no encontrado: ' + file);

const source = readFileSync(file, 'utf8');
const wasm = wasmKind(source);
// #@html / #@htv / #@htx (primera línea): como en spk, sale una página web en <nombre>_html/<nombre>.html (o _htv, _htx).
// .htv y .htx se abren en una ventana (salvo «noopen»); .html solo se genera (salvo «open»).
const firstLine = source.split('\n', 1)[0]!;
const pageExt = /^\uFEFF?#[ \t]*@(html|htv|htx)\b/i.exec(firstLine)?.[1]?.toLowerCase();
const visual = !!pageExt || isVisual(source, dirname(file));
// wasm{} en un programa de consola: el ayudante compila el paquete y el resto se traduce aquí como cualquier programa.
const consoleWasm = wasm === 'inline' && !visual && /^[ \t]*wasm[ \t]*\{(?![ \t]*use\b)/m.test(source.replace(/^[ \t]*#.*$/gm, ''));
// wasmc{}: el fichero es solo el Rust de un .wasm puro; sale en assets/.
const code = source.replace(/^[ \t]*#.*$/gm, '');
if (!visual && /^[ \t]*wasmc[ \t]*\{/m.test(code) && !/^[ \t]*(wasm|wasi)[ \t]*\{/m.test(code)) process.exit(await wasmHelper('wasmc', file));
if (wasm === 'module' || (wasm && !visual && !consoleWasm)) process.exit(await wasmHelper('run', file));
const target = detectTarget(source);
if (target === 'pwa' && !visual) die('#@pwa necesita una app visual (app / page)');
if (target !== 'bun' && target !== 'pwa') die(`spork-bun solo genera JavaScript para Bun (la cabecera pide "${target}")`);

let out = file.replace(/\.spk$/i, visual ? '.html' : '.js');
if (visual) {
  const i = args.indexOf('-o');
  if (cmd === 'build' && i >= 0) out = resolve(args[i + 1] ?? die(USO));
  if (out === file) die('la salida no puede ser el propio .spk');
  const named = cmd === 'build' && i >= 0;
  if (pageExt && !named) out = pagePath(file, pageExt);
  // Si ya hay un .html que no es nuestro, se deja como está y se escribe al lado.
  if (!pageExt && i < 0 && existsSync(out) && !readFileSync(out, 'utf8').includes('<!-- generado por spork-bun'))
    out = file.replace(/\.spk$/i, '.bun.html');
  const page = wasm ? await wasmPage(file) : compilePage(file);
  let backendFile = '', port = 0;
  if (page.backend) {
    if (target === 'pwa') die('una PWA no puede llevar bun{} / python{}: en el móvil no hay servidor que los ejecute');
    port = cmd === 'run' ? freePort() : 3200 + Number(Bun.hash(page.meta.title) % 700n);
    page.html = page.html.replace(`window.__bunPort = ${WS_PLACEHOLDER}`, `window.__bunPort = ${port}`);
    backendFile = writeBackend(file, page.backend, port);
  }
  if (target === 'pwa') {
    const dir = writePwa(file, page);
    console.log('PWA en ' + dir);
    if (cmd === 'build') process.exit(0);
    const extra = /^#[ \t]*@pwa-and\b/m.test(source) ? ['--android'] : [];
    process.exit(await Bun.spawn([Bun.which('bun') ?? die('para servir la PWA hace falta bun en el PATH'), join(dir, 'server.ts'), ...extra], { stdio: ['inherit', 'inherit', 'inherit'] }).exited);
  }
  if (pageExt) {
    mkdirSync(dirname(out), { recursive: true });
    if (/\ssingle(\s|$)/.test(firstLine)) page.html = embedAssets(file, page.html);
    else copyProgramAssets(file, dirname(out));
    if (backendFile) console.error(`aviso: lleva bun{} / python{}: «spk ${basename(out)}» no arranca ese backend; ábrelo con sporkc`);
  }
  writeFileSync(out, page.html);
  // on_wasm_ready o un .wasm aparte: la página necesita http, no vale abrirla como fichero.
  if (wasm || /\bon_wasm_ready\b|["'][^"'\n]*\.wasm["']/.test(source)) writeServer(file, out, pageExt ? join(dirname(out), 'server.ts') : undefined);
  if (cmd === 'build') {
    console.log(out);
    if (backendFile) console.log(`backend: bun --install=fallback ${basename(backendFile)}  (déjalo en marcha mientras usas la página)`);
  } else if (pageExt && (pageExt === 'html' ? !/\bopen\b/.test(firstLine) : /\bnoopen\b/.test(firstLine))) {
    console.log(out);
  } else {
    const child = backendFile ? await startBackend(backendFile, port) : null;
    const { title, windowW, windowH, icon } = page.meta;
    const rc = openWindow(page.html, { title, width: windowW, height: windowH, dir: dirname(file), icon: findIcon(file, icon) });
    let code = rc;
    if (code === null) {
      const viewer = open(out);
      code = await Bun.spawn(viewer, { stdio: ['inherit', 'inherit', 'inherit'] }).exited;
      // el navegador se suelta enseguida: el backend sigue hasta Ctrl+C
      if (child && /^(cmd|xdg-open)$/.test(viewer[0]!)) { console.log('Ctrl+C para cerrar el backend'); await child.exited; }
    }
    child?.kill();
    process.exit(code);
  }
} else if (cmd === 'build') {
  const i = args.indexOf('-o');
  if (i >= 0) out = resolve(args[i + 1] ?? die(USO));
  if (out === file) die('la salida no puede ser el propio .spk');
  save(out, compile(file, consoleWasm ? await wasmPackage(file) : undefined));
  console.log(out);
} else {
  save(out, compile(file, consoleWasm ? await wasmPackage(file) : undefined));
  // Con AOT (bun compile) el .exe no trae la línea de comandos de Bun: se usa el bun del PATH.
  // Sin AOT (bun build --compile) y sin bun instalado, BUN_BE_BUN=1 hace que el propio .exe actúe como Bun.
  const p = Bun.spawn([Bun.which('bun') ?? process.execPath, '--install=fallback', 'run', out, ...args], { stdio: ['inherit', 'inherit', 'inherit'], env: { ...process.env, BUN_BE_BUN: '1' } });
  process.exit(await p.exited);
}
