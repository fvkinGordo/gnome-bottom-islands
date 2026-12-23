# Bottom Islands (GNOME Shell Extension)

Extensión personalizada para **GNOME Shell (48–51+)** que oculta la barra superior y unifica escritorios, dock de aplicaciones, bandeja, hora y centro de control en un **único notch inferior estilo MacBook** que sube desde el borde de la pantalla:

```
   ╭──────────────────────────────────────────────────────────────────────────────╮
  ╱   ● ○   |   ‹ Apps favoritas + abiertas › | ⊞   |   🎮 💬 | 21:23 | ⚙ · 🔋   ╲
─╯────────────────────────────────────────────────────────────────────────────────╰─
```

## Características

* **Notch inferior unificado**:
  * Se asienta pegado al borde inferior (`bottom-margin: 0`) con **orejas cóncavas curvas** dibujadas en Cairo y **esquinas superiores de `20px`** — el mismo radio nativo que los modales y popups de GNOME Shell (`.popup-menu-content`).
  * Si subís `bottom-margin > 0` en preferencias, automáticamente oculta las orejas y redondea las 4 esquinas para usarlo flotante.
  * **Sección izquierda**: indicador nativo de escritorios virtuales / Actividades.
  * **Sección central**: dock de aplicaciones con favoritos reordenables por **Drag & Drop con vista previa animada**, apps abiertas no fijadas, botón de aplicaciones (`⊞`), menú nativo (clic derecho hacia arriba), rotación estable de 3+ ventanas, efecto lupa macOS, tooltips con micro-delay (`220ms`) y **flechas visuales de scroll horizontal (`‹`/`›`)** cuando abrís muchas apps.
  * **Sección derecha**: **íconos de bandeja del sistema** (AppIndicator/Discord/Steam/OBS), indicadores nativos de **grabación/pantalla compartida**, hora/notificaciones y centro de control desplegándose hacia arriba.
* **Intellihide y pantalla completa**: el notch se desliza hacia abajo cuando una ventana lo tapa o en pantalla completa, y sube suavemente al acercar el cursor al borde inferior (`2px` por defecto para evitar disparos accidentales).
* **Vista previa en vivo**: al modificar ajustes en Extension Manager, Intellihide se pausa 3.2s para ver los cambios al instante.
* **Soporte multi-monitor**: solo monitor principal, monitor específico o todos los monitores.

## Instalación

```bash
./install.sh
```

En Wayland, cerrá sesión y volvé a iniciar para que GNOME Shell cargue la extensión (o sus actualizaciones). Luego activá **Bottom Islands** desde **Extension Manager** o con:

```bash
gnome-extensions enable bottom-islands@local
```
