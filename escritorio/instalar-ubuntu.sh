#!/usr/bin/env bash
# Instala Mito en Ubuntu (GNOME): genera el .deb aquí mismo y lo instala con apt.
#   cd escritorio && ./instalar-ubuntu.sh
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "Hace falta Node 22 o más. Por ejemplo:  sudo apt install nodejs npm  (o desde https://nodejs.org)" >&2
  exit 1
fi

# El Python del escritorio (para la captura de pantalla) y el llavero (para guardar la clave cifrada).
missing=()
python3 -c 'import gi' 2>/dev/null || missing+=(python3-gi)
dpkg -s gnome-keyring >/dev/null 2>&1 || missing+=(gnome-keyring)
if [ ${#missing[@]} -gt 0 ]; then sudo apt install -y "${missing[@]}"; fi

npm ci
npm run instalador:linux
deb=$(ls -t dist/mito_*_amd64.deb | head -n1)
# apt pone el perfil de AppArmor que necesita Electron en Ubuntu 24.04 o más.
sudo apt install -y "./$deb"

echo
echo "Mito instalado. Ábralo desde Aplicaciones (Mito) o con:  mito"
echo "La primera vez pide la dirección del Worker y la clave del panel (Ajustes → Mito en el escritorio)."
