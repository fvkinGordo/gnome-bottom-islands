# Bottom Islands (GNOME Shell Extension)

Extensión personalizada para **GNOME Shell (48–51+)** que oculta la barra superior y organiza la interfaz en **3 docks flotantes unificados en la parte inferior**:

```
[ ● ○ ]        [  Apps favoritas + abiertas  | ⊞ ]        [ 09:30 | Wi-Fi · Vol · Bat ]
```

## Características

* **3 islas unificadas**:
  * **Izquierda**: indicador nativo de escritorios virtuales / Actividades.
  * **Centro**: dock integrado de aplicaciones con favoritos, apps abiertas no fijadas, botón de aplicaciones (`⊞`), menú nativo de GNOME (clic derecho hacia arriba), minimizar/alternar ventanas al hacer clic, tooltips y **protección anti-superposición** (auto-escalado + scroll horizontal).
  * **Derecha**: hora/notificaciones y centro de control con menús desplegándose hacia arriba.
* **Full Liquid Glass (estilo macOS Tahoe)** en GPU (`Shell.BlurEffect` + `Clutter.ShaderEffect` GLSL):
  * Desenfoque en vivo del fondo detrás de cada isla con recorte SDF redondeado.
  * Refracción óptica de lente en los bordes curvos + dispersión cromática RGB.
  * Bisel especular Fresnel + reflejo dinámico que sigue al cursor.
  * 3 acabados (*Cristal puro*, *Vidrio ahumado oscuro*, *Vidrio esmerilado claro*) y estilo Liquid Glass opcional para menús emergentes.
* **Efecto lupa (magnification)** suave estilo macOS al pasar el mouse sobre los íconos del dock central.
* **Colisión individual con ventanas (Intellihide)** y **revelado individual al acercar el mouse al borde inferior** (incluyendo en pantalla completa).
* **Animaciones coherentes**: al minimizar/restaurar, cada ventana se anima hacia/desde su propio ícono en el dock central.
* **Preferencias en vivo** desde **Extension Manager** (`prefs.js` con GTK4 / Libadwaita).

## Instalación

```bash
./install.sh
```

En Wayland, cerrá sesión y volvé a iniciar para que GNOME Shell cargue la extensión (o sus actualizaciones). Luego activá **Bottom Islands** desde **Extension Manager** o con:

```bash
gnome-extensions enable bottom-islands@local
```
