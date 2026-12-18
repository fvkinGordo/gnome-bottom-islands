import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {CenterAppDock} from './appDock.js';
import {
    IslandVisibilityController,
    UnredirectCoordinator,
    raiseAboveWindows,
    raisePopupAboveIslands,
} from './islandVisibility.js';
import {SecondaryMonitorSet} from './secondaryIslands.js';

const RIGHT_AUX_ROLES = ['screenRecording', 'screenSharing'];
const RIGHT_MENU_ROLES = ['dateMenu', 'quickSettings', 'screenRecording', 'screenSharing'];
const BUILTIN_PANEL_ROLES = new Set([
    'activities',
    'dateMenu',
    'quickSettings',
    'screenRecording',
    'screenSharing',
    'a11y',
    'keyboard',
    'dwellClick',
]);

export default class BottomIslandsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._originals = new Map();
        this._trayOriginals = new Map(); // container -> {indicator, parent, yAlign, yExpand, arrowSide}
        this._trayIdleIds = new Set();
        this._lastSizes = new Map();
        this._secondarySets = new Map(); // monitorIndex -> SecondaryMonitorSet
        this._positionIdleId = 0;
        this._isRestoring = false;

        this._unredirect = new UnredirectCoordinator();
        this._mainMonitorIndex = this._resolveMainMonitorIndex();

        this._leftIsland = null;
        this._rightIsland = null;
        this._trayBox = null;
        this._traySeparator = null;
        this._rightSeparator = null;
        this._centerDock = null;
        this._visibilityController = null;

        this._createIslands();
        this._setupVisibilityController();
        this._applyLayout();
        this._applyStyles();
        this._applyTopBarVisibility();
        this._applyOverviewDashVisibility();
        this._syncSecondaryMonitors();
        this._schedulePosition();

        Main.layoutManager.connectObject(
            'monitors-changed', () => this._onMonitorsChanged(),
            this
        );

        this._connectRightMenuSignals();
        this._connectTrayWatch();

        this._settings.connectObject(
            'changed::hide-top-bar', () => this._applyTopBarVisibility(),
            'changed::hide-overview-dash', () => this._applyOverviewDashVisibility(),
            'changed::show-left-island', () => {
                this._applyLayout();
                this._forEachSecondary(s => s.applyLayout());
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::show-center-island', () => {
                this._applyLayout();
                this._applyOverviewDashVisibility();
                this._forEachSecondary(s => s.applyLayout());
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::show-right-island', () => {
                this._applyLayout();
                this._forEachSecondary(s => s.applyLayout());
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::show-tray-icons', () => {
                this._syncTrayIndicators();
                this._pauseAllIntellihide();
                this._schedulePosition();
            },
            'changed::swap-right-order', () => {
                this._applyLayout();
                this._forEachSecondary(s => s.applyLayout());
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::show-apps-button', () => {
                this._centerDock?.refresh();
                this._forEachSecondary(s => s.refreshCenterDock());
                this._pauseAllIntellihide();
            },
            'changed::show-running-unpinned', () => {
                this._centerDock?.refresh();
                this._forEachSecondary(s => s.refreshCenterDock());
                this._pauseAllIntellihide();
            },
            'changed::icon-size', () => {
                this._centerDock?.refresh();
                this._forEachSecondary(s => s.refreshCenterDock());
                this._pauseAllIntellihide();
            },
            'changed::dock-magnification', () => {
                if (!this._settings.get_boolean('dock-magnification')) {
                    this._centerDock?.resetMagnification();
                    this._forEachSecondary(s => s.resetMagnification());
                }
            },
            'changed::bottom-margin', () => {
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::side-margin', () => {
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::island-gap', () => {
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::island-height', () => {
                this._applyStyles();
                this._forEachSecondary(s => s.applyStyles());
                this._centerDock?.refresh();
                this._forEachSecondary(s => s.refreshCenterDock());
                this._pauseAllIntellihide();
                this._scheduleAllPositions();
            },
            'changed::border-radius', () => {
                this._applyStyles();
                this._forEachSecondary(s => s.applyStyles());
                this._pauseAllIntellihide();
            },
            'changed::background-opacity', () => {
                this._applyStyles();
                this._forEachSecondary(s => s.applyStyles());
                this._pauseAllIntellihide();
            },
            'changed::show-border', () => {
                this._applyStyles();
                this._forEachSecondary(s => s.applyStyles());
                this._pauseAllIntellihide();
            },
            'changed::trigger-height', () => {
                this._visibilityController?.repositionTriggers();
                this._forEachSecondary(s => s.repositionTriggers());
            },
            'changed::intellihide', () => {
                this._visibilityController?.scheduleEvaluate();
                this._forEachSecondary(s => s.scheduleEvaluate());
            },
            'changed::hide-in-fullscreen', () => {
                this._visibilityController?.scheduleEvaluate();
                this._forEachSecondary(s => s.scheduleEvaluate());
            },
            'changed::reveal-in-fullscreen', () => {
                this._visibilityController?.scheduleEvaluate();
                this._forEachSecondary(s => s.scheduleEvaluate());
            },
            'changed::monitor-mode', () => this._onMonitorsChanged(),
            'changed::monitor-index', () => this._onMonitorsChanged(),
            this
        );
    }

    disable() {
        this._isRestoring = true;

        if (this._positionIdleId) {
            GLib.source_remove(this._positionIdleId);
            this._positionIdleId = 0;
        }
        if (this._trayIdleIds) {
            for (const id of this._trayIdleIds)
                GLib.source_remove(id);
            this._trayIdleIds.clear();
        }

        Main.layoutManager.disconnectObject(this);
        Main.panel?._rightBox?.disconnectObject(this);
        this._settings?.disconnectObject(this);

        for (const role of RIGHT_MENU_ROLES)
            Main.panel?.statusArea?.[role]?.menu?.disconnectObject(this);
        for (const role of RIGHT_AUX_ROLES)
            Main.panel?.statusArea?.[role]?.disconnectObject(this);

        this._destroySecondaryMonitors();

        this._visibilityController?.destroy();
        this._visibilityController = null;

        this._restoreAllTrayIndicators();
        this._restoreAllIndicators();
        this._destroyIslands();

        this._unredirect?.destroy();
        this._unredirect = null;

        if (Main.panel)
            Main.panel.show();

        if (Main.overview?.dash)
            Main.overview.dash.show();

        this._originals = null;
        this._trayOriginals = null;
        this._trayIdleIds = null;
        this._lastSizes = null;
        this._settings = null;
        this._isRestoring = false;
    }

    _resolveMainMonitorIndex() {
        const monitors = Main.layoutManager?.monitors;
        if (!monitors || monitors.length === 0)
            return 0;

        const mode = this._settings.get_string('monitor-mode');
        if (mode === 'specific') {
            const idx = this._settings.get_int('monitor-index');
            return Math.max(0, Math.min(idx, monitors.length - 1));
        }
        return Main.layoutManager.primaryIndex ?? 0;
    }

    _onMonitorsChanged() {
        const newMainIdx = this._resolveMainMonitorIndex();
        const isAllMode = this._settings.get_string('monitor-mode') === 'all';

        this._mainMonitorIndex = newMainIdx;
        this._visibilityController?.setMonitorIndex(newMainIdx);
        this._centerDock?.setMonitorConfig(newMainIdx, isAllMode);

        this._syncSecondaryMonitors();
        this._scheduleAllPositions();
    }

    _syncSecondaryMonitors() {
        this._destroySecondaryMonitors();

        const mode = this._settings.get_string('monitor-mode');
        if (mode !== 'all')
            return;

        const monitors = Main.layoutManager?.monitors ?? [];
        for (let i = 0; i < monitors.length; i++) {
            if (i === this._mainMonitorIndex)
                continue;
            const set = new SecondaryMonitorSet(
                this._settings,
                i,
                this._unredirect,
                role => this._openRightMenuFromSecondary(role)
            );
            this._secondarySets.set(i, set);
        }
    }

    _openRightMenuFromSecondary(role) {
        const indicator = Main.panel?.statusArea?.[role];
        if (!indicator?.menu)
            return;

        // Ensure primary right island is visible & mapped even if hidden by Intellihide
        this._visibilityController?.revealIsland('right');
        if (this._rightIsland) {
            this._rightIsland.show();
            this._rightIsland.opacity = 255;
            this._rightIsland.translation_y = 0;
        }

        if (indicator.menu.isOpen) {
            indicator.menu.close();
        } else {
            raisePopupAboveIslands(indicator.menu.actor);
            indicator.menu.open();
        }
    }

    _destroySecondaryMonitors() {
        for (const set of this._secondarySets.values())
            set.destroy();
        this._secondarySets.clear();
    }

    _forEachSecondary(fn) {
        for (const set of this._secondarySets.values())
            fn(set);
    }

    _pauseAllIntellihide(durationMs = 3200) {
        this._visibilityController?.pauseIntellihide(durationMs);
        this._forEachSecondary(s => s.pauseIntellihide(durationMs));
    }

    _scheduleAllPositions() {
        this._schedulePosition();
        this._forEachSecondary(s => s.schedulePosition());
    }

    _createIslands() {
        this._leftIsland = new St.BoxLayout({
            name: 'bottomIslandLeft',
            style_class: 'bottom-island bottom-island-left',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._rightIsland = new St.BoxLayout({
            name: 'bottomIslandRight',
            style_class: 'bottom-island bottom-island-right',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._trayBox = new St.BoxLayout({
            style_class: 'bottom-island-tray',
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: true,
            visible: false,
        });

        this._traySeparator = new St.Widget({
            style_class: 'bottom-island-separator',
            y_expand: true,
            visible: false,
        });

        this._rightSeparator = new St.Widget({
            style_class: 'bottom-island-separator',
            y_expand: true,
        });

        const isAllMode = this._settings.get_string('monitor-mode') === 'all';
        this._centerDock = new CenterAppDock(
            this._settings,
            () => this._schedulePosition(),
            () => this._visibilityController?.scheduleEvaluate(),
            {
                monitorIndex: this._mainMonitorIndex,
                scopeGeometriesToMonitor: isAllMode,
            }
        );
        this._centerDock.setFallbackGeometryActor(this._leftIsland);

        for (const island of [this._leftIsland, this._centerDock.actor, this._rightIsland]) {
            island.connectObject(
                'notify::width', () => this._schedulePosition(),
                'notify::height', () => this._schedulePosition(),
                this
            );
        }
    }

    _setupVisibilityController() {
        this._visibilityController = new IslandVisibilityController(
            this._settings,
            this._mainMonitorIndex,
            this._unredirect
        );

        this._visibilityController.registerIsland(
            'left',
            this._leftIsland,
            () => false,
            {onShow: () => this._schedulePosition()}
        );

        this._visibilityController.registerIsland(
            'center',
            this._centerDock.actor,
            () => Boolean(this._centerDock?.hasOpenMenu()),
            {
                onHide: () => this._centerDock?.onBeforeHide(),
                onShow: () => this._schedulePosition(),
            }
        );

        this._visibilityController.registerIsland(
            'right',
            this._rightIsland,
            () => this._hasRightMenuOpen(),
            {onShow: () => this._schedulePosition()}
        );
    }

    _hasRightMenuOpen() {
        if (RIGHT_MENU_ROLES.some(role => Boolean(Main.panel?.statusArea?.[role]?.menu?.isOpen)))
            return true;

        for (const saved of this._trayOriginals.values()) {
            if (saved.indicator?.menu?.isOpen)
                return true;
        }
        return false;
    }

    _connectRightMenuSignals() {
        for (const role of RIGHT_MENU_ROLES) {
            const menu = Main.panel?.statusArea?.[role]?.menu;
            menu?.connectObject(
                'open-state-changed', (_m, isOpen) => {
                    if (isOpen)
                        raisePopupAboveIslands(menu.actor);
                    this._visibilityController?.scheduleEvaluate();
                },
                this
            );
        }
    }

    // --- System Tray / AppIndicator capture ---

    _connectTrayWatch() {
        const rightBox = Main.panel?._rightBox;
        if (!rightBox)
            return;

        rightBox.connectObject(
            'child-added', (_box, child) => {
                if (this._isRestoring)
                    return;
                if (this._settings.get_boolean('show-right-island') &&
                    this._settings.get_boolean('show-tray-icons')) {
                    const id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                        this._trayIdleIds?.delete(id);
                        if (!this._isRestoring && this._settings)
                            this._captureTrayChild(child);
                        return GLib.SOURCE_REMOVE;
                    });
                    this._trayIdleIds?.add(id);
                }
            },
            this
        );
    }

    _findIndicatorForContainer(container) {
        const statusArea = Main.panel?.statusArea;
        if (!statusArea)
            return {role: null, indicator: null};

        for (const [role, indicator] of Object.entries(statusArea)) {
            if (indicator?.container === container)
                return {role, indicator};
        }
        return {role: null, indicator: null};
    }

    _syncTrayIndicators() {
        const shouldCapture =
            this._settings.get_boolean('show-right-island') &&
            this._settings.get_boolean('show-tray-icons');

        if (!shouldCapture) {
            this._restoreAllTrayIndicators();
            this._syncTrayVisibility();
            return;
        }

        const rightBox = Main.panel?._rightBox;
        if (rightBox) {
            for (const child of [...rightBox.get_children()])
                this._captureTrayChild(child);
        }
        this._syncTrayVisibility();
    }

    _captureTrayChild(container) {
        if (!container || !this._trayBox || this._trayOriginals.has(container))
            return;
        if (container.get_parent() !== Main.panel?._rightBox)
            return;

        const {role, indicator} = this._findIndicatorForContainer(container);
        if (role && BUILTIN_PANEL_ROLES.has(role))
            return;

        const origArrowSide = indicator?.menu?._boxPointer?.arrowSide ?? St.Side.TOP;
        this._trayOriginals.set(container, {
            indicator,
            parent: Main.panel._rightBox,
            yAlign: container.y_align,
            yExpand: container.y_expand,
            arrowSide: origArrowSide,
        });

        Main.panel._rightBox.remove_child(container);
        container.y_align = Clutter.ActorAlign.FILL;
        container.y_expand = true;
        this._trayBox.add_child(container);

        const wireTrayMenu = () => {
            if (!indicator?.menu)
                return;
            this._setIndicatorArrowSide(indicator, St.Side.BOTTOM);
            indicator.menu.disconnectObject(this);
            indicator.menu.connectObject(
                'open-state-changed', (_m, isOpen) => {
                    if (isOpen)
                        raisePopupAboveIslands(indicator.menu.actor);
                    this._visibilityController?.scheduleEvaluate();
                },
                this
            );
        };

        wireTrayMenu();

        container.connectObject(
            'notify::visible', () => this._syncTrayVisibility(),
            'destroy', () => {
                this._trayOriginals?.delete(container);
                this._syncTrayVisibility();
                this._schedulePosition();
            },
            this
        );
        indicator?.connectObject(
            'notify::visible', () => this._syncTrayVisibility(),
            'menu-set', () => wireTrayMenu(),
            this
        );

        this._syncTrayVisibility();
        this._schedulePosition();
    }

    _restoreAllTrayIndicators() {
        if (!this._trayOriginals || this._trayOriginals.size === 0)
            return;

        const prevRestoring = this._isRestoring;
        this._isRestoring = true;

        try {
            for (const [container, saved] of [...this._trayOriginals.entries()]) {
                container.disconnectObject(this);
                saved.indicator?.disconnectObject(this);
                saved.indicator?.menu?.disconnectObject(this);

                if (container.get_parent())
                    container.get_parent().remove_child(container);

                container.y_align = saved.yAlign;
                container.y_expand = saved.yExpand;

                const targetParent = (saved.parent && saved.parent.get_stage())
                    ? saved.parent
                    : Main.panel?._rightBox;
                if (targetParent)
                    targetParent.insert_child_at_index(container, 0);

                if (saved.indicator)
                    this._setIndicatorArrowSide(saved.indicator, saved.arrowSide);
            }
            this._trayOriginals.clear();
        } finally {
            this._isRestoring = prevRestoring;
        }
    }

    _syncTrayVisibility() {
        if (!this._trayBox || !this._traySeparator)
            return;

        let anyVisible = false;
        for (const container of this._trayBox.get_children()) {
            const saved = this._trayOriginals?.get(container);
            const childVisible = container.visible && (saved?.indicator ? saved.indicator.visible : true);
            if (childVisible) {
                anyVisible = true;
                break;
            }
        }

        this._trayBox.visible = anyVisible;
        this._traySeparator.visible = anyVisible;
    }

    _destroyIslands() {
        for (const orphan of [this._trayBox, this._traySeparator, this._rightSeparator]) {
            if (orphan && !orphan.get_parent())
                orphan.destroy();
        }

        if (this._centerDock) {
            this._centerDock.actor?.disconnectObject(this);
            this._centerDock.destroy();
            this._centerDock = null;
        }

        for (const island of [this._leftIsland, this._rightIsland]) {
            if (!island)
                continue;
            island.disconnectObject(this);
            if (island.get_parent())
                Main.layoutManager.removeChrome(island);
            island.destroy();
        }
        this._leftIsland = null;
        this._rightIsland = null;
        this._trayBox = null;
        this._traySeparator = null;
        this._rightSeparator = null;
    }

    _syncIslandChrome(id, island, enabled) {
        if (!island)
            return;

        if (enabled) {
            if (!island.get_parent()) {
                Main.layoutManager.addTopChrome(island, {
                    affectsStruts: false,
                    trackFullscreen: false,
                });
                raiseAboveWindows(island);
            }
            if (!this._visibilityController?.isIslandHidden(id))
                island.show();
        } else {
            if (island.get_parent())
                Main.layoutManager.removeChrome(island);
            island.hide();
        }

        this._visibilityController?.setIslandEnabled(id, enabled);
    }

    _applyTopBarVisibility() {
        if (!Main.panel)
            return;

        if (this._settings.get_boolean('hide-top-bar'))
            Main.panel.hide();
        else
            Main.panel.show();
    }

    _applyOverviewDashVisibility() {
        const dash = Main.overview?.dash;
        if (!dash)
            return;

        const hideDash =
            this._settings.get_boolean('show-center-island') &&
            this._settings.get_boolean('hide-overview-dash');

        if (hideDash)
            dash.hide();
        else
            dash.show();
    }

    _applyLayout() {
        const showLeft = this._settings.get_boolean('show-left-island');
        const showCenter = this._settings.get_boolean('show-center-island');
        const showRight = this._settings.get_boolean('show-right-island');
        const swapRight = this._settings.get_boolean('swap-right-order');

        // Left island: Activities / Workspace dots
        if (showLeft)
            this._moveIndicatorToIsland('activities', this._leftIsland);
        else
            this._restoreIndicator('activities');
        this._syncIslandChrome('left', this._leftIsland, showLeft);

        // Center island: Integrated Apps Dock
        this._syncIslandChrome('center', this._centerDock?.actor, showCenter);

        // Right island: Tray + Screen Recording/Sharing + Clock + Control Center
        for (const widget of [this._trayBox, this._traySeparator, this._rightSeparator]) {
            if (widget?.get_parent())
                widget.get_parent().remove_child(widget);
        }

        if (showRight) {
            this._rightIsland.add_child(this._trayBox);
            this._rightIsland.add_child(this._traySeparator);

            for (const auxRole of RIGHT_AUX_ROLES)
                this._moveIndicatorToIsland(auxRole, this._rightIsland);

            const firstRole = swapRight ? 'quickSettings' : 'dateMenu';
            const secondRole = swapRight ? 'dateMenu' : 'quickSettings';

            this._moveIndicatorToIsland(firstRole, this._rightIsland);
            this._rightIsland.add_child(this._rightSeparator);
            this._moveIndicatorToIsland(secondRole, this._rightIsland);
        } else {
            this._restoreAllTrayIndicators();
            for (const auxRole of RIGHT_AUX_ROLES)
                this._restoreIndicator(auxRole);
            this._restoreIndicator('dateMenu');
            this._restoreIndicator('quickSettings');
        }
        this._syncTrayIndicators();
        this._syncIslandChrome('right', this._rightIsland, showRight);
    }

    _moveIndicatorToIsland(role, targetIsland) {
        const indicator = Main.panel?.statusArea?.[role];
        if (!indicator?.container || !targetIsland)
            return;

        const container = indicator.container;

        if (!this._originals.has(role)) {
            const origParent = container.get_parent();
            const origIndex = origParent
                ? origParent.get_children().indexOf(container)
                : -1;
            const origArrowSide = indicator.menu?._boxPointer?.arrowSide ?? St.Side.TOP;

            this._originals.set(role, {
                parent: origParent,
                index: origIndex,
                yAlign: container.y_align,
                yExpand: container.y_expand,
                arrowSide: origArrowSide,
            });
        }

        const currentParent = container.get_parent();
        if (currentParent)
            currentParent.remove_child(container);

        container.y_align = Clutter.ActorAlign.FILL;
        container.y_expand = true;
        targetIsland.add_child(container);

        if (RIGHT_AUX_ROLES.includes(role)) {
            container.visible = indicator.visible;
            indicator.connectObject(
                'notify::visible', () => {
                    container.visible = indicator.visible;
                    this._schedulePosition();
                },
                this
            );
        } else {
            container.show();
        }

        this._setIndicatorArrowSide(indicator, St.Side.BOTTOM);
    }

    _restoreIndicator(role) {
        const saved = this._originals?.get(role);
        if (!saved)
            return;

        const prevRestoring = this._isRestoring;
        this._isRestoring = true;

        try {
            const indicator = Main.panel?.statusArea?.[role];
            if (indicator?.container) {
                const container = indicator.container;
                if (RIGHT_AUX_ROLES.includes(role))
                    indicator.disconnectObject(this);
                const currentParent = container.get_parent();
                if (currentParent)
                    currentParent.remove_child(container);

                container.y_align = saved.yAlign;
                container.y_expand = saved.yExpand;
                container.show();

                const targetParent = this._resolveFallbackParent(role, saved.parent);
                if (targetParent) {
                    const nChildren = targetParent.get_n_children();
                    const insertIndex = saved.index >= 0
                        ? Math.min(saved.index, nChildren)
                        : nChildren;
                    targetParent.insert_child_at_index(container, insertIndex);
                }

                this._setIndicatorArrowSide(indicator, saved.arrowSide);
            }

            this._originals.delete(role);
        } finally {
            this._isRestoring = prevRestoring;
        }
    }

    _restoreAllIndicators() {
        for (const role of [...this._originals.keys()])
            this._restoreIndicator(role);
    }

    _resolveFallbackParent(role, savedParent) {
        if (savedParent && savedParent.get_stage())
            return savedParent;

        if (!Main.panel)
            return null;

        if (role === 'activities')
            return Main.panel._leftBox;
        if (role === 'dateMenu')
            return Main.panel._centerBox;
        if (role === 'quickSettings')
            return Main.panel._rightBox;

        return Main.panel._rightBox;
    }

    _setIndicatorArrowSide(indicator, side) {
        const boxPointer = indicator?.menu?._boxPointer;
        if (boxPointer && typeof boxPointer.updateArrowSide === 'function')
            boxPointer.updateArrowSide(side);
    }

    _applyStyles() {
        const height = this._settings.get_int('island-height');
        const radius = this._settings.get_int('border-radius');
        const clampedRadius = Math.min(radius, Math.floor(height / 2));
        const opacity = this._settings.get_int('background-opacity') / 100.0;
        const showBorder = this._settings.get_boolean('show-border');

        const borderRule = showBorder
            ? 'border: 1px solid rgba(255, 255, 255, 0.12);'
            : 'border: 1px solid transparent;';

        const inlineStyle = [
            `border-radius: ${clampedRadius}px;`,
            `background-color: rgba(36, 36, 38, ${opacity.toFixed(2)});`,
            borderRule,
        ].join(' ');

        for (const island of [this._leftIsland, this._centerDock?.actor, this._rightIsland]) {
            if (!island)
                continue;
            island.set_height(height);
            island.set_style(inlineStyle);
        }
        this._centerDock?.syncButtonRadii();
    }

    _schedulePosition() {
        if (this._positionIdleId)
            return;

        this._positionIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._positionIdleId = 0;
            this._positionIslands();
            return GLib.SOURCE_REMOVE;
        });
    }

    _measureActor(id, actor, fallbackHeight) {
        if (actor.visible) {
            const [, natW] = actor.get_preferred_width(-1);
            const [, natH] = actor.get_preferred_height(-1);
            const w = natW > 0 ? natW : actor.width;
            const h = natH > 0 ? natH : (actor.height > 0 ? actor.height : fallbackHeight);
            if (w > 0 && h > 0) {
                this._lastSizes.set(id, [w, h]);
                return [w, h];
            }
        }

        const cached = this._lastSizes?.get(id);
        if (cached)
            return cached;

        return [actor.width > 0 ? actor.width : 80, actor.height > 0 ? actor.height : fallbackHeight];
    }

    _setPosIfChanged(actor, x, y) {
        const rx = Math.round(x);
        const ry = Math.round(y);
        if (Math.round(actor.x) !== rx || Math.round(actor.y) !== ry)
            actor.set_position(rx, ry);
    }

    _positionIslands() {
        const monitors = Main.layoutManager?.monitors;
        const monitor = monitors?.[this._mainMonitorIndex] ?? Main.layoutManager?.primaryMonitor;
        if (!monitor)
            return;

        const bottomMargin = this._settings.get_int('bottom-margin');
        const sideMargin = this._settings.get_int('side-margin');
        const gap = this._settings.get_int('island-gap');
        const unifiedHeight = this._settings.get_int('island-height');

        const showLeft = this._settings.get_boolean('show-left-island') && Boolean(this._leftIsland);
        const showRight = this._settings.get_boolean('show-right-island') && Boolean(this._rightIsland);
        const centerActor = this._centerDock?.actor;
        const showCenter = this._settings.get_boolean('show-center-island') && Boolean(centerActor);

        const [leftW, leftH] = showLeft
            ? this._measureActor('left', this._leftIsland, unifiedHeight)
            : [0, unifiedHeight];
        const [rightW, rightH] = showRight
            ? this._measureActor('right', this._rightIsland, unifiedHeight)
            : [0, unifiedHeight];

        const minCenterReserve = showCenter ? 160 : 0;
        const gapCount = (showLeft && showCenter ? 1 : 0) + (showRight && showCenter ? 1 : 0) +
            (showLeft && showRight && !showCenter ? 1 : 0);
        const maxSafeSideMargin = Math.max(
            0,
            Math.floor((monitor.width - leftW - rightW - minCenterReserve - gap * gapCount) / 2)
        );
        const effectiveSideMargin = Math.min(sideMargin, maxSafeSideMargin);

        let leftRightEdge = monitor.x + effectiveSideMargin;
        let rightLeftEdge = monitor.x + monitor.width - effectiveSideMargin;

        if (showLeft) {
            const x = monitor.x + effectiveSideMargin;
            const y = monitor.y + monitor.height - leftH - bottomMargin;
            this._setPosIfChanged(this._leftIsland, x, y);
            this._visibilityController?.updateIslandRect('left', x, y, leftW, leftH);
            leftRightEdge = x + leftW + gap;
        }

        if (showRight) {
            const x = monitor.x + monitor.width - rightW - effectiveSideMargin;
            const y = monitor.y + monitor.height - rightH - bottomMargin;
            this._setPosIfChanged(this._rightIsland, x, y);
            this._visibilityController?.updateIslandRect('right', x, y, rightW, rightH);
            rightLeftEdge = x - gap;
        }

        if (showCenter) {
            const availableWidth = Math.max(120, rightLeftEdge - leftRightEdge);
            this._centerDock.setAvailableWidth(availableWidth);

            let rawW, h;
            if (centerActor.visible) {
                [rawW, h] = this._measureActor('center', centerActor, unifiedHeight);
            } else {
                rawW = this._centerDock.estimateWidth();
                h = unifiedHeight;
                this._lastSizes.set('center', [rawW, h]);
            }

            const w = Math.min(rawW, availableWidth);
            const idealX = monitor.x + (monitor.width - w) / 2;
            const maxX = Math.max(leftRightEdge, rightLeftEdge - w);
            const clampedX = Math.max(leftRightEdge, Math.min(idealX, maxX));
            const y = monitor.y + monitor.height - h - bottomMargin;

            this._setPosIfChanged(centerActor, clampedX, y);
            this._centerDock.setRestRect(clampedX, y, w, h);
            this._visibilityController?.updateIslandRect('center', clampedX, y, w, h);
        }

        this._centerDock?.scheduleIconGeometriesUpdate();
    }
}
