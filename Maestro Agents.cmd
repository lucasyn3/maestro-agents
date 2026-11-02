@echo off
rem Duplo clique para abrir o Maestro Agents. Fechar esta janela encerra o servidor.
title Maestro Agents
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node 20 ou mais novo: https://nodejs.org
  pause
  exit /b 1
)
node scripts\launch.mjs %*
if errorlevel 1 pause
