@echo off
chcp 65001 >nul
title Balcao - servidor do WhatsApp
cd /d "%~dp0"
if not exist local.mjs (
  echo Voce abriu este arquivo de dentro do zip. Feche esta janela, clique com o botao direito no arquivo .zip, escolha "Extrair tudo" e abra este arquivo de dentro da pasta extraida.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Falta instalar o Node.js. Baixe a versao LTS em nodejs.org, instale e abra este arquivo de novo.
  pause
  exit /b 1
)
node local.mjs
pause
