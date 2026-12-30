# spork-bun
Imagina un lenguaje al estilo de Python o Ruby, pero con llaves `{}`, para crear apps en JavaScript y HTML: esa es la idea.

Compilador de **Spork** (`.spk`) a **JavaScript para Bun**. Con un solo comando, `sporkc`, salen:

- programas de consola (`.js`);
- apps con interfaz (`.html`) que se abren en su propia ventana;
- apps con **WebAssembly** escrito en Rust;
- **PWA** instalables en el móvil.

¿Primera vez? Sigue el [tutorial](TUTORIAL.md).

## Requisitos

| Para | Hace falta |
|---|---|
| Compilar `sporkc` y ejecutar programas | [Bun](https://bun.sh) 1.5 o posterior |
| Ventana propia | `spkui.dll` junto a `sporkc.exe` (si no, se usa `spk.exe` o el navegador) |
| `wasm { }`, `wasmc { }`, `#@wasm` | Rust, `wasm-pack` y `spork-wasm.js` junto a `sporkc.exe` |
| `#@pwa-and` | `adb` (platform-tools de Android) |
| `python { }` | [uv](https://docs.astral.sh/uv/) |

## Instalación

En Windows:

```powershell
cd spork-bun
.\crea.cmd
copy sporkc.exe C:\spork\ -Force
copy spork-wasm.js C:\spork\ -Force
xcopy libs C:\spork\libs /E /I /Y
```

`C:\spork` tiene que estar en el PATH.

En Linux:

```sh
sh deps.sh        # dependencias (sh deps.sh min: solo Bun)
sh crea.sh
mkdir -p ~/spork && cp -r sporkc spork-wasm.js libs ~/spork/
export PATH="$HOME/spork:$PATH"   # para dejarlo fijo, en ~/.bashrc
```

## Uso

```powershell
sporkc run archivo.spk [argumentos]      # compila y ejecuta
sporkc archivo.spk                       # igual que run
sporkc build archivo.spk                 # solo genera la salida
sporkc build archivo.spk -o salida.js    # con otro nombre
```

## Qué genera

| El `.spk` | Salida |
|---|---|
| Programa de consola | `archivo.js` |
| Con `app` / `page` | `archivo.html` (o `archivo.bun.html` si ya hay un `.html` escrito a mano) |
| Con `wasm { }` o `wasmc { }` | además `assets\` y `archivo_server.ts` |
| Con `bun { }` o `python { }` en una app | además `archivo.backend.ts`, que se arranca solo con `run` |
| `#@pwa` | carpeta `archivo_pwa\` y la sirve en `localhost` |
| `#@pwa-and` | lo mismo, y la abre en el móvil o emulador |

## Límites conocidos

- Las PWA no admiten `bun { }` ni `python { }`: en el móvil no hay servidor que los ejecute.
- Los gráficos cargan Chart.js de internet.
- El wasm solo se recompila si cambia el código Rust (`wasm`, `wasmc`, `@crate`).

## Carpetas

| Ruta | Contenido |
|---|---|
| `spork.ts` | El comando `sporkc` |
| `core\` | Lexer, parser y emisores de JavaScript y HTML |
| `libs\` | Librerías `.spk` (calendario, q5, three, chartjs, sqlite...) |
| `spork-wasm.js` | Ayudante para wasm: el compilador anterior empaquetado (generado) |
| `wasm_entry.ts` | Fuente del ayudante y cómo regenerarlo |
| `example\` | Ejemplos. No todos están probados con `spork-bun` |

## Licencia

[MIT](LICENSE)
