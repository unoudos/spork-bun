@echo off
rem sporkc.exe con AOT: necesita Bun 1.5 o posterior (bun upgrade)
cd /d "%~dp0"

if not exist "C:\spork" mkdir "C:\spork"

bun compile --trim ./spork.ts --outfile "C:\spork\sporkc.exe"
if errorlevel 1 (
  echo Error al compilar
  exit /b 1
)

copy /y spork-wasm.js C:\spork\
if errorlevel 1 (
  echo Error al copiar spork-wasm.js
  exit /b 1
)

echo Generado en C:\spork\sporkc.exe
