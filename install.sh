#!/usr/bin/env bash
set -euo pipefail

UUID="bottom-islands@local"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="$SCRIPT_DIR/$UUID"
DEST_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"

echo "Compilando esquema GSettings..."
glib-compile-schemas "$SRC_DIR/schemas"

echo "Instalando extensión en $DEST_DIR..."
mkdir -p "$(dirname "$DEST_DIR")"
rm -rf "$DEST_DIR"
cp -r "$SRC_DIR" "$DEST_DIR"

echo ""
echo "Listo: $UUID instalado."
echo "Ahora:"
echo "  1. Si estás en Wayland, cerrá sesión y volvé a iniciar (o probalo primero en una ventana de prueba)."
echo "  2. Activá 'Bottom Islands' desde Extension Manager o con:"
echo "     gnome-extensions enable $UUID"
echo "  3. Ajustá altura, márgenes y opacidad desde la ruedita de configuración de 'Bottom Islands' en Extension Manager."
