@echo off
rem sporkc.exe con AOT: necesita Bun 1.5 o posterior (bun upgrade)
cd /d "%~dp0"
bun compile ./spork.ts --outfile sporkc.exe
