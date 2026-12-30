# Tutorial de spork-bun

## 1. Hola, mundo

`hola.spk`:

```spk
nombre = "Spork"
print("Hola #{nombre}!")
```

```powershell
sporkc run hola.spk
```

## 2. Variables, funciones y bucles

```spk
def factorial(n) {
  if n <= 1 {
    1
  } else {
    n * factorial(n - 1)
  }
}

for i in range(1, 6) {
  print("#{i}! = #{factorial(i)}")
}

doble = ->(x) { x * 2 }
print(doble(21))
```

El valor de la última expresión es lo que devuelve la función.

## 3. Hashes y structs

```spk
persona = { nombre: "Ana", edad: 30 }
print(persona["nombre"])
print(keys(persona))

struct Punto {
  x: float
  y: float
}

p = Punto(3.0, 4.0)
print("distancia: #{sqrt(p.x * p.x + p.y * p.y)}")
```

## 4. Una app con ventana

`contador.spk`:

```spk
# @title "Contador"
# @color "#6200ee"
# @windowW 400
# @windowH 500

import "gui"

app "Contador" {
  page Inicio "/" {
    state {
      cuenta = 0
    }

    h1 "Contador"
    card {
      text "Vas por #{cuenta}"
    }
    row {
      button "Sumar" {
        onClick: { cuenta = cuenta + 1 }
      }
      button "A cero" {
        onClick: { cuenta = 0 }
      }
    }
  }
}
```

`sporkc run contador.spk` genera `contador.html` y abre la ventana. El icono sale de `contador.ico` o `contador.png` si están al lado.

Con varias `page`, se navega con `go("/ruta")`.

## 5. Gráficos

```spk
# @title "Ventas"

import "graphics"

app "Ventas" {
  page Inicio "/" {
    chart {
      type: "line"
      label: "Ventas"
      xs: ["Ene", "Feb", "Mar", "Abr"]
      ys: [120, 190, 150, 220]
    }
  }
}
```

Los tipos incluyen `line`, `bar` y `pie`. Hace falta internet para cargar Chart.js.

## 6. Rust dentro de la app (wasm)

La parte pesada va en `wasm { rust { } }` y se usa desde `on_wasm_ready`. El ejemplo completo es `example\gui\fluidos\fluidos.spk`:

```powershell
sporkc run example\gui\fluidos\fluidos.spk
```

La primera vez tarda, porque compila Rust. Después solo recompila si cambia el Rust. El navegador no carga wasm con doble clic en el `.html`; usa `bun fluidos_server.ts`.

## 7. Instalarla en el móvil (PWA)

Añade una línea al principio del `.spk`:

```
#@pwa-and
```

1. En el móvil, activa **Opciones de desarrollador → Depuración por USB** y conéctalo (o arranca un emulador).
2. `sporkc run contador.spk`
3. En el Chrome del móvil: **⋮ → Añadir a pantalla de inicio → Instalar**.

Deja la consola abierta hasta que esté instalada. Después debería abrirse sin cable y sin conexión.

- Comprueba que el móvil se ve con `adb devices`: tiene que salir `device`.
- Para repetir sin recompilar: `bun contador_pwa\server.ts --android`.
- Con `#@pwa` solo se genera y se sirve en el PC. Para compartirla, sube la carpeta a una web con HTTPS (GitHub Pages sirve).

## 8. Bun y Python con librerías

En una app, `bun { }` y `python { }` corren en tu PC y se llaman con `await $backend.nombre(...)`.

```spk
# @title "Backend"
import "gui"

bun {
  const ms = require('ms');
  function duracion(n) { return ms(Number(n), { long: true }); }
}

python {
  def numero(n):
    import humanize
    return humanize.intcomma(int(n))
}

app "Backend" {
  page Inicio "/" {
    state {
      a = ""
      b = ""
    }
    button "Bun" {
      onClick: { a = await $backend.duracion(90000000) }
    }
    button "Python" {
      onClick: { b = await $backend.numero(1234567) }
    }
    text "bun = #{a}"
    text "python = #{b}"
  }
}
```

No hay que instalar nada a mano:

- **npm:** basta el `require` o el `import`; Bun descarga lo que falte.
- **Python:** `uv` instala lo que aparezca en los `import`. Si el paquete se llama distinto que el módulo, indícalo dentro del bloque con `# uv: pythonnet, otro-paquete` (entonces hay que ponerlos todos).

La primera llamada tarda más, mientras se descargan.

