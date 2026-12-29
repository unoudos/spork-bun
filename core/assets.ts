// assets.ts — textos que el compilador incrusta (spork.js / spork.css reactivo, Chart.js sin red).
// Cada entorno los pone una vez: assets_web.ts (esbuild, loader text) o src2/assets_bun.ts (import … with { type: 'text' }).
export const A = { sporkJs: '', sporkCss: '', chart: '' };
export const setAssets = (a: Partial<typeof A>): void => { Object.assign(A, a); };
