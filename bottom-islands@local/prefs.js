import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const GLASS_STYLES = [
    {id: 'clear', label: 'Cristal puro (macOS Tahoe)'},
    {id: 'dark', label: 'Vidrio ahumado oscuro'},
    {id: 'frost', label: 'Vidrio esmerilado claro'},
];

export default class BottomIslandsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Bottom Islands',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(page);

        // --- Full Liquid Glass (macOS style) ---
        const glassGroup = new Adw.PreferencesGroup({
            title: 'Full Liquid Glass (estilo macOS)',
            description: 'Vidrio líquido en GPU con blur en vivo, refracción en bordes, dispersión RGB y brillo dinámico que sigue al cursor.',
        });
        page.add(glassGroup);

        this._addSwitchRow(glassGroup, settings, 'liquid-glass',
            'Activar Full Liquid Glass',
            'Reemplaza el fondo plano por vidrio óptico real en las 3 islas.');

        this._addComboRow(glassGroup, settings, 'liquid-glass-style',
            'Acabado del vidrio',
            'Elegí el tinte y contraste del cristal.',
            GLASS_STYLES);

        this._addSpinRow(glassGroup, settings, 'glass-blur-radius',
            'Intensidad de desenfoque (px)',
            'Radio de blur del vidrio en tiempo real.',
            0, 48, 2);

        this._addSpinRow(glassGroup, settings, 'glass-refraction',
            'Refracción y dispersión RGB (%)',
            'Efecto lente y borde prismático curvo del cristal.',
            0, 100, 5);

        this._addSpinRow(glassGroup, settings, 'glass-specular',
            'Brillo Fresnel y luz del cursor (%)',
            'Bisel luminoso superior y destello especular interactivo al mover el mouse.',
            0, 100, 5);

        this._addSwitchRow(glassGroup, settings, 'liquid-glass-popups',
            'Liquid Glass en menús emergentes',
            'Aplica transparencia y bordes de cristal al calendario, centro de control y menú de apps.');

        // --- General / Islands ---
        const generalGroup = new Adw.PreferencesGroup({
            title: 'Islas, colisión y barra superior',
            description: 'Controlá los 3 docks unificados y su ocultado inteligente.',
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
            'Dock integrado con favoritos, apps abiertas y protección anti-superposición.');

        this._addSwitchRow(generalGroup, settings, 'show-right-island',
            'Isla derecha (Hora y Centro de control)',
            'Reloj, notificaciones y centro de control.');

        this._addSwitchRow(generalGroup, settings, 'intellihide',
            'Colisión individual con ventanas (Intellihide)',
            'Cada isla se oculta sola si una ventana la toca y aparece al llevar el mouse a su zona abajo.');

        this._addSwitchRow(generalGroup, settings, 'hide-in-fullscreen',
            'Ocultar en pantalla completa',
            'Esconde las 3 islas cuando hay videos o juegos en pantalla completa.');

        this._addSwitchRow(generalGroup, settings, 'reveal-in-fullscreen',
            'Revelar con el mouse en pantalla completa',
            'Muestra individualmente cada isla al acercar el mouse a su parte del borde inferior.');

        // --- Center Apps Dock ---
        const dockGroup = new Adw.PreferencesGroup({
            title: 'Dock central de aplicaciones',
            description: 'Comportamiento al estilo macOS / Ubuntu con escalado automático si hay muchas apps.',
        });
        page.add(dockGroup);

        this._addSwitchRow(dockGroup, settings, 'dock-magnification',
            'Efecto lupa al pasar el mouse (estilo macOS)',
            'Agranda suavemente el ícono bajo el cursor y sus vecinos.');

        this._addSpinRow(dockGroup, settings, 'icon-size',
            'Tamaño máximo de íconos (px)',
            'Se reduce automáticamente si abrís muchas apps para nunca tapar las islas laterales.',
            20, 64, 2);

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
            description: 'Las 3 islas comparten exactamente la misma altura y forma.',
        });
        page.add(positionGroup);

        this._addSpinRow(positionGroup, settings, 'island-height',
            'Altura de las 3 islas (px)',
            'Altura unificada para izquierda, centro y derecha.',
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

        this._addSpinRow(positionGroup, settings, 'border-radius',
            'Radio de bordes (px)',
            'Curvatura de las esquinas en las 3 islas.',
            0, 48, 1);

        // --- Classic Fallback Appearance ---
        const styleGroup = new Adw.PreferencesGroup({
            title: 'Apariencia modo clásico (si Liquid Glass está apagado)',
        });
        page.add(styleGroup);

        this._addSpinRow(styleGroup, settings, 'background-opacity',
            'Opacidad del fondo (%)',
            'Transparencia compartida en modo clásico.',
            0, 100, 2);

        this._addSwitchRow(styleGroup, settings, 'show-border',
            'Mostrar borde sutil',
            'Línea suave alrededor de las 3 islas en modo clásico.');
    }

    _addSwitchRow(group, settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({title, subtitle});
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
    }

    _addSpinRow(group, settings, key, title, subtitle, lower, upper, step) {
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
        group.add(row);
    }

    _addComboRow(group, settings, key, title, subtitle, items) {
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
        });

        settings.connect(`changed::${key}`, () => {
            const val = settings.get_string(key);
            const idx = items.findIndex(i => i.id === val);
            if (idx >= 0 && row.selected !== idx)
                row.selected = idx;
        });

        group.add(row);
    }
}
