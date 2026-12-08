#!/usr/bin/env bash
# Atualização automática do servidor do Balcão. O install.sh liga este script a cada 10 minutos.
# Baixa a versão mais nova e, se a pasta server mudou, monta e reinicia o servidor.
# Se a montagem falhar, o servidor antigo continua ligado e ele tenta de novo na próxima vez.

main() {
  set -euo pipefail
  local dir="${BALCAO_DIR:-/opt/balcao}" mark="/var/lib/balcao-deployed" new last
  exec 9>/run/balcao-update.lock
  flock -n 9 || exit 0

  git -C "$dir" fetch -q origin main
  git -C "$dir" reset -q --hard origin/main
  new="$(git -C "$dir" rev-parse HEAD)"
  last="$(cat "$mark" 2>/dev/null || echo none)"
  [ "$new" = "$last" ] && exit 0

  # Só remonta o servidor se algo na pasta server mudou desde a última versão ligada.
  if [ "$last" = none ] || ! git -C "$dir" diff --quiet "$last" "$new" -- server 2>/dev/null; then
    echo "Versão nova ${new:0:7}: montando o servidor..."
    (cd "$dir/server" && docker compose up -d --build --remove-orphans)
    docker image prune -f >/dev/null 2>&1 || true
    echo "Servidor atualizado para ${new:0:7}."
  fi
  echo "$new" > "$mark"
}

# Tudo fica dentro de main: o bash lê a função inteira antes de rodar,
# então o "git reset" pode trocar este arquivo sem atrapalhar a execução.
main "$@"
