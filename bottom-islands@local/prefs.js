import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const MONITOR_MODES = [
    {id: 'primary', label: 'Solo monitor principal'},
    {id: 'specific', label: 'Monitor específico'},
    {id: 'all', label: 'Todos los monitores'},
];

export default class BottomIslandsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Bottom Islands',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(page);

        // --- General / Islands ---
        const generalGroup = new Adw.PreferencesGroup({
            title: 'Islas, colisión y barra superior',
            description: 'Controlá los 3 docks unificados y su ocultado inteligente. Al modificar ajustes se muestran en vivo automáticamente.',
        });
        page.add(generalGroup);

        this._addSwitchRow(generalGroup, settings, 'hide-top-bar',
            'Ocultar barra superior',
            'Esconde el panel superior nativo para liberar espacio arriba.');

        this._addSwitchRow(generalGroup, settings, 'show-left-island',
            'Isla izquierda (Escritorios)',
            'Indicador de espacios de trabajo y botón de Actividades.');

        this._addSwitchRow(generalGroup, settings, 'show-center-island',
            'Isla central (Apps)',
            'Dock integrado con favoritos, arrastrar y soltar, apps abiertas y anti-superposición.');

        this._addSwitchRow(generalGroup, settings, 'show-right-island',
            'Isla derecha (Hora y Centro de control)',
            'Reloj, notificaciones, indicadores y centro de control.');

        this._addSwitchRow(generalGroup, settings, 'show-tray-icons',
            'Mostrar íconos de bandeja del sistema',
            'Incluye íconos de apps en segundo plano (Discord, Steam, OBS, AppIndicator) en la isla derecha.');

        this._addSwitchRow(generalGroup, settings, 'intellihide',
            'Colisión individual con ventanas (Intellihide)',
            'Cada isla se oculta sola si una ventana la toca y aparece al llevar el mouse a su borde inferior.');

        this._addSwitchRow(generalGroup, settings, 'hide-in-fullscreen',
            'Ocultar en pantalla completa',
            'Esconde las 3 islas cuando hay videos o juegos en pantalla completa.');

        this._addSwitchRow(generalGroup, settings, 'reveal-in-fullscreen',
            'Revelar con el mouse en pantalla completa',
            'Muestra individualmente cada isla al acercar el mouse a su zona del borde inferior.');

        this._addSpinRow(generalGroup, settings, 'trigger-height',
            'Sensibilidad del borde inferior (px)',
            '2px evita disparos accidentales con barras de YouTube, VLC o VS Code.',
            1, 10, 1);

        // --- Multi-monitor ---
        const monitorGroup = new Adw.PreferencesGroup({
            title: 'Multi-monitor',
            description: 'Elegí en qué pantallas se muestran las 3 islas.',
        });
        page.add(monitorGroup);

        const monitorIndexRow = this._createSpinRow(settings, 'monitor-index',
            'Número de monitor específico',
            'Índice del monitor (0 = primero, 1 = segundo, etc.).',
            0, 7, 1);

        const syncMonitorIndexSensitivity = () => {
            monitorIndexRow.sensitive = settings.get_string('monitor-mode') === 'specific';
        };

        this._addComboRow(monitorGroup, settings, 'monitor-mode',
            'Dónde mostrar las islas',
            'En modo "Todos los monitores", cada pantalla tiene sus 3 islas y colisión independiente.',
            MONITOR_MODES,
            syncMonitorIndexSensitivity);

        monitorGroup.add(monitorIndexRow);
        syncMonitorIndexSensitivity();

        // --- Center Apps Dock ---
        const dockGroup = new Adw.PreferencesGroup({
            title: 'Dock central de aplicaciones',
            description: 'Arrastrá favoritos para reordenarlos; clic derecho abre el menú nativo.',
        });
        page.add(dockGroup);

        this._addSwitchRow(dockGroup, settings, 'dock-magnification',
            'Efecto lupa al pasar el mouse',
            'Agranda suavemente el ícono bajo el cursor y sus vecinos.');

        this._addSpinRow(dockGroup, settings, 'icon-size',
            'Tamaño máximo de íconos (px)',
            'Se reduce automáticamente si abrís muchas apps para nunca tapar las islas laterales.',
            20, 64, 2);

        this._addSpinRow(dockGroup, settings, 'tooltip-delay-ms',
            'Retardo de tooltips (ms)',
            'Espera antes de mostrar el nombre de cada app (0 = instantáneo).',
            0, 1000, 20);

        this._addSwitchRow(dockGroup, settings, 'show-apps-button',
            'Mostrar botón de aplicaciones (⊞)',
            'Abre el cajón de todas las aplicaciones desde el dock central.');

        this._addSwitchRow(dockGroup, settings, 'show-running-unpinned',
            'Mostrar apps abiertas no fijadas',
            'Muestra las apps abiertas aunque no estén fijadas como favoritas.');

        this._addSwitchRow(dockGroup, settings, 'click-minimize',
            'Minimizar o alternar al hacer clic',
            'Si hacés clic en la app en foco, la minimiza (o rota entre sus ventanas).');

        this._addSwitchRow(dockGroup, settings, 'hide-overview-dash',
            'Ocultar dock nativo en Vista general',
            'Evita que se duplique el dock al presionar Super o abrir el cajón de apps.');

        this._addSwitchRow(dockGroup, settings, 'swap-right-order',
            'Invertir orden en la isla derecha',
            'Muestra Centro de control primero y la Hora a la derecha.');

        // --- Position & Size ---
        const positionGroup = new Adw.PreferencesGroup({
            title: 'Posición y dimensiones unificadas',
            description: 'Las 3 islas comparten exactamente la misma altura exterior y curvatura.',
        });
        page.add(positionGroup);

        this._addSpinRow(positionGroup, settings, 'island-height',
            'Altura de las 3 islas (px)',
            'Altura exterior exacta para izquierda, centro y derecha.',
            36, 88, 2);

        this._addSpinRow(positionGroup, settings, 'bottom-margin',
            'Margen inferior (px)',
            'Distancia desde el borde inferior de la pantalla.',
            0, 120, 1);

        this._addSpinRow(positionGroup, settings, 'side-margin',
            'Margen lateral (px)',
            'Separación de las islas laterales respecto a los bordes de la pantalla.',
            0, 600, 2);

        this._addSpinRow(positionGroup, settings, 'island-gap',
            'Separación mínima entre islas (px)',
            'Espacio garantizado entre el dock central y las islas izquierda/derecha.',
            4, 80, 2);

        // --- Appearance ---
        const styleGroup = new Adw.PreferencesGroup({
            title: 'Apariencia compartida',
        });
        page.add(styleGroup);

        this._addSpinRow(styleGroup, settings, 'border-radius',
            'Radio de bordes (px)',
            'Curvatura de las esquinas en las 3 islas.',
            0, 48, 1);

        this._addSpinRow(styleGroup, settings, 'background-opacity',
            'Opacidad del fondo (%)',
            'Transparencia idéntica para las 3 islas.',
            0, 100, 2);

        this._addSwitchRow(styleGroup, settings, 'show-border',
            'Mostrar borde sutil',
            'Línea suave alrededor de las 3 islas para resaltar sobre cualquier fondo.');
    }

    _addSwitchRow(group, settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({title, subtitle});
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }

    _createSpinRow(settings, key, title, subtitle, lower, upper, step) {
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment: new Gtk.Adjustment({
                lower,
                upper,
                step_increment: step,
                page_increment: step * 5,
            }),
        });
        settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _addSpinRow(group, settings, key, title, subtitle, lower, upper, step) {
        group.add(this._createSpinRow(settings, key, title, subtitle, lower, upper, step));
    }

    _addComboRow(group, settings, key, title, subtitle, items, onChanged = null) {
        const model = Gtk.StringList.new(items.map(i => i.label));
        const row = new Adw.ComboRow({
            title,
            subtitle,
            model,
        });

        const current = settings.get_string(key);
        const currentIdx = Math.max(0, items.findIndex(i => i.id === current));
        row.selected = currentIdx;

        row.connect('notify::selected', () => {
            const chosen = items[row.selected];
            if (chosen && settings.get_string(key) !== chosen.id)
                settings.set_string(key, chosen.id);
            onChanged?.();
        });

        const changedId = settings.connect(`changed::${key}`, () => {
            const val = settings.get_string(key);
            const idx = items.findIndex(i => i.id === val);
            if (idx >= 0 && row.selected !== idx)
                row.selected = idx;
            onChanged?.();
        });

        row.connect('destroy', () => settings.disconnect(changedId));

        group.add(row);
    }
}
