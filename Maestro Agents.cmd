@echo off
rem Duplo clique para abrir o Maestro Agents. Na primeira vez ele gera o programa e o atalho.
title Maestro Agents
cd /d "%~dp0"
rem O programa com janela propria, quando ja foi gerado (npm run atalho).
if exist "Maestro Agents.exe" if "%~1"=="" (
  start "" "Maestro Agents.exe"
  exit /b 0
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node 20 ou mais novo: https://nodejs.org
  pause
  exit /b 1
)
node scripts\launch.mjs %*
if errorlevel 1 pause
