# Bottom Islands (GNOME Shell Extension)

Extensión personalizada para **GNOME Shell (48–51+)** que oculta la barra superior y organiza la interfaz en **3 docks flotantes unificados en la parte inferior**:

```
[ ● ○ ]        [ ‹  Apps favoritas + abiertas  › | ⊞ ]        [ 🎮 💬 | 11:05 | Wi-Fi · Vol · Bat ]
```

## Características

* **3 islas unificadas** (misma altura exterior, opacidad, radio de bordes y separación):
  * **Izquierda**: indicador nativo de escritorios virtuales / Actividades.
  * **Centro**: dock integrado de aplicaciones con favoritos reordenables por **Drag & Drop**, apps abiertas no fijadas, botón de aplicaciones (`⊞`), menú nativo de GNOME (clic derecho hacia arriba), rotación estable de 3+ ventanas, efecto lupa sin recorte, **tooltips con micro-delay configurable (`220ms`)**, y **protección anti-superposición** con auto-escalado + **flechas visuales de scroll horizontal (`‹`/`›`)**.
  * **Derecha**: **íconos de bandeja del sistema** (AppIndicator/Discord/Steam/OBS), indicadores nativos de **grabación/pantalla compartida**, hora/notificaciones y centro de control desplegándose hacia arriba.
* **Colisión individual con ventanas (Intellihide)** y **revelado individual en pantalla completa** con borde inferior preciso configurable (`2px` por defecto) y desactivación temporal balanceada de `unredirect`.
* **Vista previa en vivo**: al modificar ajustes visuales en Extension Manager, Intellihide se pausa automáticamente 3.2s para ver los cambios al instante incluso con la ventana maximizada.
* **Soporte multi-monitor**: elegí entre solo monitor principal, un monitor específico o todos los monitores (con colisión y minimizado independientes por pantalla).
* **Animaciones coherentes**: al minimizar/restaurar, cada ventana se anima hacia/desde su propio ícono en el dock de su monitor.

## Instalación

```bash
./install.sh
```

En Wayland, cerrá sesión y volvé a iniciar para que GNOME Shell cargue la extensión (o sus actualizaciones). Luego activá **Bottom Islands** desde **Extension Manager** o con:

```bash
gnome-extensions enable bottom-islands@local
```
