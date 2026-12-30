#!/bin/sh
# sporkc con AOT: necesita Bun 1.5 o posterior (bun upgrade)
set -e
cd "$(dirname "$0")"
bun compile ./spork.ts --outfile sporkc
