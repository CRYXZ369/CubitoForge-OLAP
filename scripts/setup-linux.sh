#!/usr/bin/env bash
set -euo pipefail

echo "==> Preparando entorno de CubitoForge OLAP en Linux..."

if [[ -f /etc/os-release ]]; then
  # shellcheck disable=SC1091
  source /etc/os-release
else
  echo "No se pudo detectar la distribución Linux (/etc/os-release no encontrado)."
  exit 1
fi

case "${ID:-}" in
  ubuntu|debian|pop|linuxmint)
    echo "==> Detectado ${PRETTY_NAME:-Debian/Ubuntu}. Instalando dependencias vía apt..."
    sudo apt-get update
    sudo apt-get install -y \
      libwebkit2gtk-4.1-dev \
      build-essential \
      curl \
      wget \
      file \
      libxdo-dev \
      libssl-dev \
      libayatana-appindicator3-dev \
      librsvg2-dev \
      pkg-config \
      rpm
    ;;
  fedora|rhel|centos|rocky|almalinux)
    echo "==> Detectado ${PRETTY_NAME:-Fedora/RHEL}. Instalando dependencias vía dnf..."
    sudo dnf install -y \
      openssl-devel \
      webkit2gtk4.1-devel \
      gtk3-devel \
      libsoup3-devel \
      libappindicator-gtk3-devel \
      librsvg2-devel \
      pkgconf-pkg-config \
      gcc
    ;;
  *)
    echo "Distribución '${ID:-desconocida}' no automatizada. Instala manualmente WebKitGTK 4.1, GTK3, OpenSSL devel y pkg-config."
    ;;
esac

for cmd in node npm rustc cargo; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: '$cmd' no está instalado o no está en PATH."
    echo "  - Node.js >= 20: https://nodejs.org/"
    echo "  - Rust/Cargo:    https://rustup.rs/"
    exit 1
  fi
done

echo "==> Versiones detectadas:"
echo "    node:  $(node --version)"
echo "    npm:   $(npm --version)"
echo "    rustc: $(rustc --version)"
echo "    cargo: $(cargo --version)"

echo "==> Instalando dependencias npm..."
npm install

echo ""
echo "Listo. Comandos disponibles:"
echo "  npm run tauri dev     # Ejecutar aplicación en desarrollo"
echo "  npm run tauri build   # Generar instalador (.deb / .rpm / .AppImage)"
