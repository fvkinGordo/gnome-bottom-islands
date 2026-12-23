import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const LAYOUT_STYLES = [
    {id: 'notch', label: 'Notch inferior (estilo MacBook)'},
    {id: 'floating', label: 'Dock flotante (redondeado)'},
    {id: 'gnome', label: 'Original de GNOME'},
];

const BG_COLORS = [
    {id: 'black', label: 'Negro puro (#000000 — bisel MacBook)'},
    {id: 'dark', label: 'Gris carbón (#1c1c20 — GNOME oscuro)'},
];

const MONITOR_MODES = [
    {id: 'primary', label: 'Solo monitor principal'},
    {id: 'specific', label: 'Monitor específico'},
    {id: 'all', label: 'Todos los monitores'},
];

function applyLayoutPreset(settings, styleId) {
    if (styleId === 'notch') {
        settings.set_string('notch-bg-color', 'black');
        settings.set_int('bottom-margin', 0);
        settings.set_int('border-radius', 20);
        settings.set_int('background-opacity', 100);
        settings.set_boolean('show-border', false);
        settings.set_boolean('hide-top-bar', true);
    } else if (styleId === 'floating') {
        settings.set_string('notch-bg-color', 'dark');
        settings.set_int('bottom-margin', 10);
        settings.set_int('border-radius', 20);
        settings.set_int('background-opacity', 84);
        settings.set_boolean('show-border', true);
        settings.set_boolean('hide-top-bar', true);
    }
}

export default class BottomIslandsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Bottom Islands',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(page);

        // --- Presets / Layout Style ---
        const presetGroup = new Adw.PreferencesGroup({
            title: 'Estilo general',
            description: 'Cambiá con un clic entre el notch inferior, dock flotante o volver al GNOME original sin desinstalar.',
        });
        page.add(presetGroup);

        const dependentGroups = [];
        const syncGroupsSensitivity = () => {
            const isGnome = settings.get_string('layout-style') === 'gnome';
            for (const grp of dependentGroups)
                grp.sensitive = !isGnome;
        };

        this._addComboRow(presetGroup, settings, 'layout-style',
            'Modo de diseño',
            'Elegí cómo se ve y organiza tu escritorio.',
            LAYOUT_STYLES,
            chosenId => {
                if (chosenId)
                    applyLayoutPreset(settings, chosenId);
                syncGroupsSensitivity();
            });

        const bgColorRow = this._addComboRow(presetGroup, settings, 'notch-bg-color',
            'Color base',
            'Negro puro para fundirse con el marco de la pantalla o gris carbón estilo GNOME.',
            BG_COLORS);

        // --- General / Sections ---
        const generalGroup = new Adw.PreferencesGroup({
            title: 'Secciones, colisión y barra superior',
            description: 'Al mover ajustes se muestra en vivo automáticamente.',
        });
        page.add(generalGroup);
        dependentGroups.push(generalGroup);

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
            'Incluye íconos de apps en segundo plano (Discord, Steam, OBS, AppIndicator).');

        this._addSwitchRow(generalGroup, settings, 'intellihide',
            'Ocultar al tocar ventanas (Intellihide)',
            'Baja automáticamente si una ventana lo tapa y sube al llevar el mouse al borde inferior.');

        this._addSwitchRow(generalGroup, settings, 'hide-in-fullscreen',
            'Ocultar en pantalla completa',
            'Esconde el dock cuando hay videos o juegos en pantalla completa.');

        this._addSwitchRow(generalGroup, settings, 'reveal-in-fullscreen',
            'Revelar con el mouse en pantalla completa',
            'Hace subir el dock al acercar el mouse al borde inferior.');

        this._addSpinRow(generalGroup, settings, 'trigger-height',
            'Sensibilidad del borde inferior (px)',
            '2px evita disparos accidentales con barras de YouTube, VLC o VS Code.',
            1, 10, 1);

        // --- Multi-monitor ---
        const monitorGroup = new Adw.PreferencesGroup({
            title: 'Multi-monitor',
            description: 'Elegí en qué pantallas se muestra el dock.',
        });
        page.add(monitorGroup);
        dependentGroups.push(monitorGroup);

        const monitorIndexRow = this._createSpinRow(settings, 'monitor-index',
            'Número de monitor específico',
            'Índice del monitor (0 = primero, 1 = segundo, etc.).',
            0, 7, 1);

        const syncMonitorIndexSensitivity = () => {
            monitorIndexRow.sensitive = settings.get_string('monitor-mode') === 'specific';
        };

        this._addComboRow(monitorGroup, settings, 'monitor-mode',
            'Dónde mostrar el dock',
            'En modo "Todos los monitores", cada pantalla tiene su dock y colisión independiente.',
            MONITOR_MODES,
            syncMonitorIndexSensitivity);

        monitorGroup.add(monitorIndexRow);
        syncMonitorIndexSensitivity();

        // --- Center Apps Dock ---
        const dockGroup = new Adw.PreferencesGroup({
            title: 'Dock de aplicaciones',
            description: 'Arrastrá favoritos para reordenarlos; clic derecho abre el menú nativo.',
        });
        page.add(dockGroup);
        dependentGroups.push(dockGroup);

        this._addSwitchRow(dockGroup, settings, 'dock-magnification',
            'Efecto lupa al pasar el mouse',
            'Agranda suavemente el ícono bajo el cursor y sus vecinos.');

        this._addSpinRow(dockGroup, settings, 'icon-size',
            'Tamaño máximo de íconos (px)',
            'Se reduce automáticamente si abrís muchas apps para nunca desbordar la pantalla.',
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

        // --- Position & Size ---
        const positionGroup = new Adw.PreferencesGroup({
            title: 'Posición y dimensiones',
            description: 'En modo Notch con margen inferior 0 se dibujan las orejas curvas estilo MacBook.',
        });
        page.add(positionGroup);
        dependentGroups.push(positionGroup);

        this._addSpinRow(positionGroup, settings, 'island-height',
            'Altura del dock (px)',
            'Altura exterior exacta del dock unificado.',
            36, 88, 2);

        this._addSpinRow(positionGroup, settings, 'bottom-margin',
            'Margen inferior (px)',
            '0 = pegado al borde inferior con orejas curvas; mayor a 0 lo hace flotar.',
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
        dependentGroups.push(styleGroup);

        this._addSpinRow(styleGroup, settings, 'border-radius',
            'Radio de curvas (px)',
            '20px coincide exactamente con los modales/popups nativos de GNOME Shell.',
            0, 48, 1);

        this._addSpinRow(styleGroup, settings, 'background-opacity',
            'Opacidad del fondo (%)',
            '100% para negro sólido estilo bisel; ~82% para dock flotante translúcido.',
            0, 100, 2);

        this._addSwitchRow(styleGroup, settings, 'show-border',
            'Mostrar borde sutil',
            'Agrega un borde fino (en modo flotante rodea las 4 esquinas; en notch solo el borde superior).');

        const syncBgSensitivity = () => {
            bgColorRow.sensitive = settings.get_string('layout-style') !== 'gnome';
        };
        const styleChangedId = settings.connect('changed::layout-style', () => {
            syncGroupsSensitivity();
            syncBgSensitivity();
        });
        window.connect('close-request', () => settings.disconnect(styleChangedId));

        syncGroupsSensitivity();
        syncBgSensitivity();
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

    _addComboRow(group, settings, key, title, subtitle, items, onUserChanged = null) {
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
            if (chosen && settings.get_string(key) !== chosen.id) {
                settings.set_string(key, chosen.id);
                onUserChanged?.(chosen.id);
            }
        });

        const changedId = settings.connect(`changed::${key}`, () => {
            const val = settings.get_string(key);
            const idx = items.findIndex(i => i.id === val);
            if (idx >= 0 && row.selected !== idx)
                row.selected = idx;
        });

        row.connect('destroy', () => settings.disconnect(changedId));

        group.add(row);
        return row;
    }
}
