# Bottom Islands (GNOME Shell Extension)

Extensión personalizada para **GNOME Shell (48–51+)** que oculta la barra superior y organiza la interfaz en **3 docks flotantes unificados en la parte inferior**:

```
[ ● ○ ]        [  Apps favoritas + abiertas  | ⊞ ]        [ 09:30 | Wi-Fi · Vol · Bat ]
```

## Características

* **3 islas unificadas** (misma altura, opacidad, bordes redondeados y separación):
  * **Izquierda**: indicador nativo de escritorios virtuales / Actividades.
  * **Centro**: dock integrado de aplicaciones con favoritos, apps abiertas no fijadas, botón de aplicaciones (`⊞`), menú nativo de GNOME (clic derecho hacia arriba), minimizar/alternar ventanas al hacer clic, efecto lupa suave, tooltips y **protección anti-superposición** (auto-escalado + scroll horizontal).
  * **Derecha**: hora/notificaciones y centro de control con menús desplegándose hacia arriba.
* **Colisión individual con ventanas (Intellihide)**: cada isla se oculta de forma independiente cuando una ventana la toca y reaparece al llevar el mouse a su zona del borde inferior.
* **Pantalla completa con revelado individual**: se ocultan en pantalla completa y podés revelar individualmente cualquiera de las 3 islas moviendo el mouse a su borde inferior (desactiva temporalmente el unredirect y eleva la isla sobre la ventana fullscreen).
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
