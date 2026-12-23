# Bottom Islands (GNOME Shell Extension)

Extensión personalizable para **GNOME Shell (48–51+)** que te permite cambiar con un solo clic desde **Extension Manager** entre 3 estilos de escritorio:

## Modos de diseño (Presets)

### 1. Notch inferior (estilo MacBook) — *por defecto*
Un único notch **negro puro (`#000000`)** que sube desde el borde inferior de la pantalla con **orejas cóncavas curvas** dibujadas en Cairo y esquinas superiores de **`20px`** (el mismo radio nativo de los modales/popups de GNOME Shell).

```
   ╭──────────────────────────────────────────────────────────────────────────────╮
  ╱   ● ○  |  22:31   |   ‹ Apps favoritas + abiertas › | ⊞   |   🎮 💬 · ⚙ · 🔋   ╲
─╯────────────────────────────────────────────────────────────────────────────────╰─
```

### 2. Dock flotante (redondeado)
El mismo dock unificado pero flotando sobre el borde inferior (`bottom-margin: 10`), con las **4 esquinas redondeadas**, sombra difusa, fondo gris carbón translúcido (`84%`) y borde sutil.

```
   ╭──────────────────────────────────────────────────────────────────────────────╮
   │   ● ○  |  22:31   |   ‹ Apps favoritas + abiertas › | ⊞   |   🎮 💬 · ⚙ · 🔋   │
   ╰──────────────────────────────────────────────────────────────────────────────╯
```

### 3. Original de GNOME
Restaura al instante la barra superior nativa (`Main.panel`) y el dock nativo de Vista general sin necesidad de desinstalar la extensión.

---

## Características

* **Dock de aplicaciones integrado**:
  * Favoritos reordenables por **Drag & Drop con vista previa animada** (los demás íconos se desplazan en vivo).
  * Apps abiertas no fijadas, botón de todas las aplicaciones (`⊞`) y rotación estable entre 3+ ventanas de una misma app.
  * **Efecto lupa macOS** al pasar el mouse, tooltips con micro-delay configurable (`220ms`) y menú contextual nativo (clic derecho abriendo hacia arriba).
  * **Anti-desbordamiento**: auto-escalado de íconos + **flechas visuales de scroll horizontal (`‹`/`›`)** cuando hay muchas apps abiertas.
* **Intellihide y pantalla completa estables**: el notch baja cuando una ventana lo toca o en pantalla completa y sube con una animación suave (`EASE_OUT_QUINT`) al acercar el cursor al borde inferior (`2px` por defecto). Bloquea `unredirect` mientras está visible sobre cualquier ventana para evitar parpadeos en Wayland (incluyendo GPUs híbridas Intel + NVIDIA).
* **Bandeja e indicadores**: soporte para íconos de bandeja (`AppIndicator`/Discord/Steam/OBS) e indicadores nativos de grabación/pantalla compartida.
* **Personalización en vivo**: color base (*Negro puro* o *Gris carbón*), altura, márgenes, radio de bordes, opacidad, borde sutil y soporte **multi-monitor** (*principal*, *específico* o *todos*).
* **Vista previa en vivo**: al mover ajustes en Extension Manager, Intellihide se pausa 3.2s para ver los cambios al instante.

## Instalación

```bash
./install.sh
```

En Wayland, cerrá sesión y volvé a iniciar para que GNOME Shell cargue la extensión (o sus actualizaciones). Luego activá **Bottom Islands** desde **Extension Manager** o con:

```bash
gnome-extensions enable bottom-islands@local
```

### Probar cambios sin cerrar sesión (GNOME Shell 49+/51+)

```bash
dbus-run-session -- gnome-shell --devkit --wayland
```

### Soporte de bandeja del sistema (opcional)

Para ver íconos de Discord, Steam, OBS, etc. dentro del notch, instalá y activá la extensión de AppIndicator:

```bash
sudo pacman -S gnome-shell-extension-appindicator
```
