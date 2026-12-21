#!/bin/bash
# Liga o servidor do Balcão neste Mac. Para desligar, feche esta janela.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Falta instalar o Node.js. Baixe a versão LTS em nodejs.org, instale e abra este arquivo de novo."
  read -r -p "Aperte Enter para fechar."
  exit 1
fi
node local.mjs
read -r -p "Aperte Enter para fechar."
