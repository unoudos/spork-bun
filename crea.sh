#!/bin/sh
# sporkc con AOT: necesita Bun 1.5 o posterior (bun upgrade)
set -e
cd "$(dirname "$0")"
bun compile ./spork.ts --outfile sporkc
# para que lite-editor y cualquier terminal lo encuentren (enlace: sporkc busca sus libs junto al original)
mkdir -p "$HOME/.local/bin"
ln -sf "$PWD/sporkc" "$HOME/.local/bin/sporkc"
echo "sporkc enlazado en ~/.local/bin"
