#!/bin/sh
# Dependencias de spork-bun en Linux. Instala solo lo que falte.
#   sh deps.sh       todo: Bun, Rust + wasm-pack (wasm), uv (python{}) y adb (#@pwa-and)
#   sh deps.sh min   solo lo necesario para compilar sporkc y ejecutar programas (Bun)
set -e

tiene() { command -v "$1" >/dev/null 2>&1; }

SUDO=""
if [ "$(id -u)" -ne 0 ]; then SUDO="sudo"; fi

if tiene apt-get; then
    instalar() { $SUDO apt-get install -y "$@" || { $SUDO apt-get update && $SUDO apt-get install -y "$@"; }; }
    CC_PKG=build-essential; ADB_PKG=adb
elif tiene dnf; then
    instalar() { $SUDO dnf install -y "$@"; }
    CC_PKG=gcc; ADB_PKG=android-tools
elif tiene pacman; then
    instalar() { $SUDO pacman -S --needed --noconfirm "$@"; }
    CC_PKG=base-devel; ADB_PKG=android-tools
elif tiene zypper; then
    instalar() { $SUDO zypper install -y "$@"; }
    CC_PKG=gcc; ADB_PKG=android-tools
else
    echo "No conozco este gestor de paquetes: instala a mano curl, unzip, un compilador de C y adb."
    exit 1
fi

tiene curl  || instalar curl
tiene unzip || instalar unzip
tiene xdg-open || instalar xdg-utils

export PATH="$HOME/.bun/bin:$HOME/.cargo/bin:$HOME/.local/bin:$PATH"

if tiene bun; then
    echo "Bun $(bun --version): ya está (si es anterior a 1.5, ejecuta: bun upgrade)"
else
    curl -fsSL https://bun.sh/install | bash
fi

if [ "$1" != "min" ]; then
    tiene cc || instalar "$CC_PKG"
    tiene cargo  || curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
    if tiene rustup; then rustup target add wasm32-unknown-unknown wasm32-wasip1; fi
    tiene wasm-pack || cargo install wasm-pack
    tiene uv  || curl -LsSf https://astral.sh/uv/install.sh | sh
    tiene adb || instalar "$ADB_PKG"
fi

echo
echo "Listo. Abre una terminal nueva y ejecuta: sh crea.sh"
