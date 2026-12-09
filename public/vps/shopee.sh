#!/bin/bash
# Servidor de IP fixo para a Shopee (IP Whitelist). Roda no VPS (Ubuntu 22.04/24.04), como root:
#   curl -fsSL https://erp-ponto-certo.vercel.app/vps/shopee.sh | bash
# Instala o tinyproxy só como túnel (CONNECT) para os hosts da Shopee, com usuário e senha, e liga o firewall.
# O TLS vai do ERP direto à Shopee: este servidor não vê a Partner Key, os tokens nem os dados dos pedidos.
# No fim imprime a linha SHOPEE_PROXY_URL para colocar no .env do ERP. Rodar de novo gera uma senha nova.
set -euo pipefail

PORTA=8888
SENHA=$(openssl rand -hex 24)

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q tinyproxy ufw unattended-upgrades curl

cat > /etc/tinyproxy/filtro <<'EOF'
^openplatform\.shopee\.com\.br$
^openplatform\.sandbox\.test-stable\.shopee\.sg$
^partner\.shopeemobile\.com$
^partner\.test-stable\.shopeemobile\.com$
EOF

cat > /etc/tinyproxy/tinyproxy.conf <<EOF
User tinyproxy
Group tinyproxy
Port $PORTA
Timeout 60
LogFile "/var/log/tinyproxy/tinyproxy.log"
LogLevel Notice
PidFile "/run/tinyproxy/tinyproxy.pid"
MaxClients 50
BasicAuth erp $SENHA
ConnectPort 443
Filter "/etc/tinyproxy/filtro"
FilterType ere
FilterDefaultDeny Yes
DisableViaHeader Yes
EOF
chmod 640 /etc/tinyproxy/tinyproxy.conf
chgrp tinyproxy /etc/tinyproxy/tinyproxy.conf

systemctl enable tinyproxy >/dev/null 2>&1
systemctl restart tinyproxy

ufw allow 22/tcp >/dev/null
ufw allow $PORTA/tcp >/dev/null
ufw --force enable >/dev/null

# atualizações de segurança automáticas
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

IP=$(curl -4 -s https://api.ipify.org || hostname -I | awk '{print $1}')

# teste: a Shopee responde pelo túnel e outro site é bloqueado
sleep 1
if curl -s -o /dev/null -w '%{http_code}' -x "http://erp:$SENHA@127.0.0.1:$PORTA" https://openplatform.shopee.com.br/api/v2/shop/get_shop_info | grep -qE '^[2-5][0-9][0-9]$'; then
  echo "Teste: Shopee alcançada pelo túnel (ok)"
else
  echo "ATENÇÃO: a Shopee não respondeu pelo túnel; veja /var/log/tinyproxy/tinyproxy.log"
fi
if curl -s -o /dev/null -x "http://erp:$SENHA@127.0.0.1:$PORTA" https://www.google.com 2>/dev/null; then
  echo "ATENÇÃO: um site fora da Shopee passou pelo túnel (o filtro não está ativo)"
else
  echo "Teste: sites fora da Shopee bloqueados (ok)"
fi

echo
echo "IP fixo deste servidor (cadastrar no IP Whitelist do app na Shopee): $IP"
echo "Linha para o .env do ERP (não mande para ninguém):"
echo "SHOPEE_PROXY_URL=http://erp:$SENHA@$IP:$PORTA"
