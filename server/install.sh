#!/usr/bin/env bash
# Instala (ou atualiza) o servidor do Balcão numa VPS com Ubuntu ou Debian.
#
# No terminal da VPS, como root, cole esta linha e aperte Enter:
#   curl -fsSL https://raw.githubusercontent.com/Toniizx/balcao/main/server/install.sh | bash
#
# O que ele faz:
#   1. instala o git e o Docker, se faltar;
#   2. baixa o Balcão em /opt/balcao;
#   3. pede as duas chaves (só na primeira vez) e guarda em /opt/balcao/server/.env;
#   4. liga o servidor, que volta sozinho se a VPS reiniciar;
#   5. liga a atualização automática: a cada 10 minutos ele confere se tem versão nova e se atualiza.
# Rodar de novo não estraga nada: só atualiza.
#
# As chaves também podem vir de variáveis (BALCAO_SUPABASE_SECRET_KEY e BALCAO_ANTHROPIC_API_KEY).

main() {
  set -euo pipefail
  REPO="${BALCAO_REPO:-https://github.com/Toniizx/balcao.git}"
  DIR="${BALCAO_DIR:-/opt/balcao}"
  ENV_FILE="$DIR/server/.env"

  [ "$(id -u)" -eq 0 ] || fail "rode como root. Na VPS, entre como root (ou rode: sudo -i) e cole a linha de novo."
  command -v apt-get >/dev/null 2>&1 || fail "este instalador é para Ubuntu ou Debian."

  step "1/5 Instalando o que falta (git e Docker). Pode levar uns minutos..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq >/dev/null
  apt-get install -y -qq git curl ca-certificates >/dev/null
  if ! command -v docker >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | sh >/dev/null
  fi
  docker compose version >/dev/null 2>&1 || fail "o Docker foi instalado sem o 'docker compose'. Rode a linha de novo."
  add_swap

  step "2/5 Baixando a versão mais nova do Balcão..."
  if [ -d "$DIR/.git" ]; then
    git -C "$DIR" fetch -q origin main
    git -C "$DIR" reset -q --hard origin/main
  else
    git clone -q "$REPO" "$DIR"
  fi

  step "3/5 Chaves"
  setup_env

  step "4/5 Ligando o servidor. Na primeira vez demora uns 3 minutos..."
  (cd "$DIR/server" && docker compose up -d --build --remove-orphans)
  git -C "$DIR" rev-parse HEAD > /var/lib/balcao-deployed

  step "5/5 Ligando a atualização automática..."
  setup_autoupdate

  sleep 5
  if [ "$(docker compose -f "$DIR/server/docker-compose.yml" ps --status running -q | wc -l)" -ge 1 ]; then
    ok "Pronto! O servidor está ligado."
    echo "No painel do admin, o quadro \"Servidor do WhatsApp\" deve ficar verde em até 1 minuto."
    echo "Depois, no app da loja, clique em \"Conectar WhatsApp\" e leia o QR Code com o celular da loja."
    echo
    echo "Para ver o que o servidor está fazendo:  cd $DIR/server && docker compose logs -f"
  else
    echo "O servidor não ficou ligado. As últimas linhas dele:"
    (cd "$DIR/server" && docker compose logs --tail 30) || true
    fail "veja a mensagem acima. Se for chave errada, rode: rm $ENV_FILE  e cole a linha de instalação de novo."
  fi
}

step() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
ok() { printf '\n\033[1;32m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mErro: %s\033[0m\n' "$*" >&2; exit 1; }

# Lê uma chave da tela, confere o começo dela e devolve sem espaços.
ask_key() {
  local prompt="$1" prefix="$2" value
  [ -r /dev/tty ] || fail "não achei a tela para digitar a chave. Rode a linha num terminal normal."
  while :; do
    printf '%s\n> ' "$prompt" > /dev/tty
    IFS= read -r value < /dev/tty || fail "não consegui ler o que foi colado."
    value="$(printf '%s' "$value" | tr -d '[:space:]')"
    if [[ "$value" == "$prefix"* && "$value" =~ ^[A-Za-z0-9_-]+$ ]]; then
      printf '%s' "$value"
      return
    fi
    printf 'Essa chave não parece certa (ela começa com %s). Cole de novo.\n' "$prefix" > /dev/tty
  done
}

# Valor de uma linha CHAVE=valor do .env (vazio se não tiver).
env_value() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 || true; }

setup_env() {
  local supa anth
  supa="$(env_value SUPABASE_SECRET_KEY)"
  anth="$(env_value ANTHROPIC_API_KEY)"
  if [ -n "$supa" ] && [ -n "$anth" ]; then
    echo "As chaves já estão guardadas. Para trocar, rode: nano $ENV_FILE"
    return
  fi
  [ -f "$ENV_FILE" ] || cp "$DIR/server/.env.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "As chaves ficam guardadas só nesta VPS, no arquivo $ENV_FILE."
  if [ -z "$supa" ]; then
    supa="${BALCAO_SUPABASE_SECRET_KEY:-}"
    [ -n "$supa" ] || supa="$(ask_key "Cole a chave secreta do Supabase (Supabase > Project Settings > API Keys > Secret keys, começa com sb_secret_):" "sb_secret_")"
    set_env SUPABASE_SECRET_KEY "$supa"
  fi
  if [ -z "$anth" ]; then
    anth="${BALCAO_ANTHROPIC_API_KEY:-}"
    [ -n "$anth" ] || anth="$(ask_key "Cole a chave da API do Claude (console.anthropic.com > API Keys, começa com sk-ant-):" "sk-ant-")"
    set_env ANTHROPIC_API_KEY "$anth"
  fi
  echo "Chaves guardadas."
}

set_env() {
  local name="$1" value="$2" tmp
  tmp="$(mktemp)"
  grep -v "^$name=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$name" "$value" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

# VPS com pouca memória: cria 2 GB de memória extra no disco, para a montagem do servidor não travar.
add_swap() {
  local mem_mb
  mem_mb="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  if [ "$mem_mb" -lt 1900 ] && [ "$(swapon --show --noheadings | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
    echo "A VPS tem pouca memória (${mem_mb} MB). Criando 2 GB de memória extra no disco..."
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
}

setup_autoupdate() {
  if ! command -v systemctl >/dev/null 2>&1 || [ ! -d /run/systemd/system ]; then
    echo "Esta VPS não tem systemd: a atualização automática não foi ligada."
    echo "Para atualizar, cole a linha de instalação de novo quando tiver versão nova."
    return
  fi
  cat > /etc/systemd/system/balcao-update.service <<EOF
[Unit]
Description=Atualiza o servidor do Balcão
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
Environment=BALCAO_DIR=$DIR
ExecStart=/bin/bash $DIR/server/update.sh
EOF
  cat > /etc/systemd/system/balcao-update.timer <<'EOF'
[Unit]
Description=Confere a cada 10 minutos se tem versão nova do Balcão

[Timer]
OnBootSec=3min
OnUnitActiveSec=10min

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now balcao-update.timer >/dev/null 2>&1
  echo "Ligada. Para ver o histórico: journalctl -u balcao-update"
}

main "$@"
