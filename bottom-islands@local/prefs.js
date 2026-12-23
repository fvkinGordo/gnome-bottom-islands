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
            title: 'Notch unificado, colisión y barra superior',
            description: 'Las 3 secciones viven juntas en un notch que sube desde el borde inferior. Al mover ajustes se muestra en vivo automáticamente.',
        });
        page.add(generalGroup);

        this._addSwitchRow(generalGroup, settings, 'hide-top-bar',
            'Ocultar barra superior',
            'Esconde el panel superior nativo para liberar espacio arriba.');

        this._addSwitchRow(generalGroup, settings, 'show-left-island',
            'Sección izquierda (Escritorios)',
            'Indicador de espacios de trabajo y botón de Actividades.');

        this._addSwitchRow(generalGroup, settings, 'show-center-island',
            'Sección central (Apps)',
            'Dock integrado con favoritos, arrastrar y soltar, apps abiertas y anti-desbordamiento.');

        this._addSwitchRow(generalGroup, settings, 'show-right-island',
            'Sección derecha (Hora y Centro de control)',
            'Reloj, notificaciones, indicadores y centro de control.');

        this._addSwitchRow(generalGroup, settings, 'show-tray-icons',
            'Mostrar íconos de bandeja del sistema',
            'Incluye íconos de apps en segundo plano (Discord, Steam, OBS, AppIndicator) dentro del notch.');

        this._addSwitchRow(generalGroup, settings, 'intellihide',
            'Ocultar al tocar ventanas (Intellihide)',
            'El notch baja automáticamente si una ventana lo tapa y sube al llevar el mouse al borde inferior.');

        this._addSwitchRow(generalGroup, settings, 'hide-in-fullscreen',
            'Ocultar en pantalla completa',
            'Esconde el notch cuando hay videos o juegos en pantalla completa.');

        this._addSwitchRow(generalGroup, settings, 'reveal-in-fullscreen',
            'Revelar con el mouse en pantalla completa',
            'Hace subir el notch al acercar el mouse al borde inferior.');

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
            title: 'Posición y dimensiones del notch',
            description: 'Margen inferior 0 = notch pegado al borde con orejas curvas estilo MacBook.',
        });
        page.add(positionGroup);

        this._addSpinRow(positionGroup, settings, 'island-height',
            'Altura del notch (px)',
            'Altura exterior exacta del dock unificado.',
            36, 88, 2);

        this._addSpinRow(positionGroup, settings, 'bottom-margin',
            'Margen inferior (px)',
            '0 = notch pegado al borde inferior con curvas cóncavas; mayor a 0 lo hace flotar.',
            0, 120, 1);

        this._addSpinRow(positionGroup, settings, 'side-margin',
            'Margen lateral mínimo (px)',
            'Espacio mínimo libre a los costados si abrís muchas apps.',
            0, 600, 2);

        // --- Appearance ---
        const styleGroup = new Adw.PreferencesGroup({
            title: 'Apariencia y curvas',
        });
        page.add(styleGroup);

        this._addSpinRow(styleGroup, settings, 'border-radius',
            'Radio de curvas superiores (px)',
            '20px coincide exactamente con los modales/popups nativos de GNOME Shell.',
            0, 48, 1);

        this._addSpinRow(styleGroup, settings, 'background-opacity',
            'Opacidad del fondo (%)',
            'Opacidad del fondo del notch y sus orejas curvas.',
            0, 100, 2);

        this._addSwitchRow(styleGroup, settings, 'show-border',
            'Mostrar borde sutil',
            'Línea fina siguiendo el contorno y las curvas del notch.');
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
