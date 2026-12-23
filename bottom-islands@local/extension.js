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
import {createNotchEar, updateNotchEar} from './notchShape.js';
import {SecondaryMonitorSet} from './secondaryIslands.js';

const NOTCH_COLORS = {
    black: [0, 0, 0],
    dark: [28, 28, 32],
};
const NOTCH_BORDER_ALPHA = 0.14;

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
        this._trayOriginals = new Map();
        this._trayIdleIds = new Set();
        this._lastSize = null;
        this._secondarySets = new Map();
        this._positionIdleId = 0;
        this._isRestoring = false;

        this._unredirect = new UnredirectCoordinator();
        this._mainMonitorIndex = this._resolveMainMonitorIndex();

        this._notchRow = null;
        this._leftEar = null;
        this._notchBody = null;
        this._rightEar = null;
        this._leftSection = null;
        this._leftDivider = null;
        this._centerDock = null;
        this._rightDivider = null;
        this._rightSection = null;
        this._trayBox = null;
        this._traySeparator = null;
        this._rightSeparator = null;
        this._visibilityController = null;

        this._createNotch();
        this._setupVisibilityController();
        this._applyLayout();
        this._applyStyles();
        this._applyTopBarVisibility();
        this._applyOverviewDashVisibility();
        this._syncSecondaryMonitors();
        this._schedulePosition();
        this._visibilityController?.playEntrance('notch');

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
                this._applyStyles();
                this._forEachSecondary(s => s.applyStyles());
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
            'changed::layout-style', () => {
                this._applyLayout();
                this._applyStyles();
                this._applyTopBarVisibility();
                this._applyOverviewDashVisibility();
                this._syncSecondaryMonitors();
                this._scheduleAllPositions();
                if (this._settings.get_string('layout-style') !== 'gnome') {
                    this._visibilityController?.playEntrance('notch');
                    this._pauseAllIntellihide();
                }
            },
            'changed::notch-bg-color', () => {
                this._applyStyles();
                this._forEachSecondary(s => s.applyStyles());
                this._pauseAllIntellihide();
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
        this._destroyNotch();

        this._unredirect?.destroy();
        this._unredirect = null;

        if (Main.panel)
            Main.panel.show();

        if (Main.overview?.dash)
            Main.overview.dash.show();

        this._originals = null;
        this._trayOriginals = null;
        this._trayIdleIds = null;
        this._lastSize = null;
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
        const layoutStyle = this._settings.get_string('layout-style');
        if (mode !== 'all' || layoutStyle === 'gnome')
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

        this._visibilityController?.revealIsland('notch');
        if (this._notchRow) {
            this._notchRow.show();
            this._notchRow.opacity = 255;
            this._notchRow.translation_y = 0;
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

    _createNotch() {
        this._notchRow = new St.BoxLayout({
            name: 'bottomNotch',
            style_class: 'bottom-notch-row',
            reactive: false,
            track_hover: true,
            y_align: Clutter.ActorAlign.END,
        });

        this._leftEar = createNotchEar('left', 14);
        this._rightEar = createNotchEar('right', 14);

        this._notchBody = new St.BoxLayout({
            name: 'bottomNotchBody',
            style_class: 'bottom-notch-body',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.FILL,
            y_expand: true,
        });

        this._notchRow.add_child(this._leftEar);
        this._notchRow.add_child(this._notchBody);
        this._notchRow.add_child(this._rightEar);

        this._leftSection = new St.BoxLayout({
            style_class: 'bottom-notch-section bottom-notch-left',
            y_align: Clutter.ActorAlign.FILL,
            y_expand: true,
        });

        this._leftClockSeparator = new St.Widget({
            style_class: 'bottom-island-separator',
            y_expand: true,
        });

        this._leftDivider = new St.Widget({
            style_class: 'bottom-notch-divider',
            y_expand: true,
        });

        this._rightDivider = new St.Widget({
            style_class: 'bottom-notch-divider',
            y_expand: true,
        });

        this._rightSection = new St.BoxLayout({
            style_class: 'bottom-notch-section bottom-notch-right',
            y_align: Clutter.ActorAlign.FILL,
            y_expand: true,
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
        this._centerDock.setFallbackGeometryActor(this._notchBody);

        this._notchRow.connectObject(
            'notify::width', () => this._schedulePosition(),
            'notify::height', () => this._schedulePosition(),
            this
        );
    }

    _setupVisibilityController() {
        this._visibilityController = new IslandVisibilityController(
            this._settings,
            this._mainMonitorIndex,
            this._unredirect
        );

        this._visibilityController.registerIsland(
            'notch',
            this._notchRow,
            () => this._hasAnyMenuOpen(),
            {
                onHide: () => this._centerDock?.onBeforeHide(),
                onShow: () => this._schedulePosition(),
            }
        );
    }

    _hasAnyMenuOpen() {
        if (this._centerDock?.hasOpenMenu())
            return true;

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
            const indicator = Main.panel?.statusArea?.[role];
            const menu = indicator?.menu;
            menu?.connectObject(
                'open-state-changed', (_m, isOpen) => {
                    if (isOpen) {
                        this._setIndicatorMenuPlacement(indicator, St.Side.BOTTOM, 0.5);
                        raisePopupAboveIslands(menu.actor);
                    }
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
        const origArrowAlignment = indicator?.menu?._arrowAlignment ?? null;
        this._trayOriginals.set(container, {
            indicator,
            parent: Main.panel._rightBox,
            yAlign: container.y_align,
            yExpand: container.y_expand,
            arrowSide: origArrowSide,
            arrowAlignment: origArrowAlignment,
        });

        Main.panel._rightBox.remove_child(container);
        container.y_align = Clutter.ActorAlign.FILL;
        container.y_expand = true;
        this._trayBox.add_child(container);

        const wireTrayMenu = () => {
            if (!indicator?.menu)
                return;
            this._setIndicatorMenuPlacement(indicator, St.Side.BOTTOM, 0.5);
            indicator.menu.disconnectObject(this);
            indicator.menu.connectObject(
                'open-state-changed', (_m, isOpen) => {
                    if (isOpen) {
                        this._setIndicatorMenuPlacement(indicator, St.Side.BOTTOM, 0.5);
                        raisePopupAboveIslands(indicator.menu.actor);
                    }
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
                    this._setIndicatorMenuPlacement(saved.indicator, saved.arrowSide, saved.arrowAlignment);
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

    _destroyNotch() {
        if (this._centerDock) {
            this._centerDock.destroy();
            this._centerDock = null;
        }

        for (const orphan of [
            this._leftSection,
            this._leftClockSeparator,
            this._leftDivider,
            this._rightDivider,
            this._rightSection,
            this._trayBox,
            this._traySeparator,
        ]) {
            if (orphan && !orphan.get_parent())
                orphan.destroy();
        }

        if (this._notchRow) {
            this._notchRow.disconnectObject(this);
            if (this._notchRow.get_parent())
                Main.layoutManager.removeChrome(this._notchRow);
            this._notchRow.destroy();
        }

        this._notchRow = null;
        this._leftEar = null;
        this._notchBody = null;
        this._rightEar = null;
        this._leftSection = null;
        this._leftClockSeparator = null;
        this._leftDivider = null;
        this._rightDivider = null;
        this._rightSection = null;
        this._trayBox = null;
        this._traySeparator = null;
    }

    _getBgRgb() {
        const colorKey = this._settings.get_string('notch-bg-color');
        return NOTCH_COLORS[colorKey] ?? NOTCH_COLORS.black;
    }

    _getEffectiveBottomMargin() {
        const layoutStyle = this._settings.get_string('layout-style');
        const raw = this._settings.get_int('bottom-margin');
        if (layoutStyle === 'floating')
            return Math.max(raw, 10);
        return raw;
    }

    _isFlushNotchMode() {
        return this._settings.get_string('layout-style') === 'notch' &&
            this._settings.get_int('bottom-margin') === 0;
    }

    _applyTopBarVisibility() {
        if (!Main.panel)
            return;

        if (this._settings.get_string('layout-style') === 'gnome') {
            Main.panel.show();
            return;
        }

        if (this._settings.get_boolean('hide-top-bar'))
            Main.panel.hide();
        else
            Main.panel.show();
    }

    _applyOverviewDashVisibility() {
        const dash = Main.overview?.dash;
        if (!dash)
            return;

        if (this._settings.get_string('layout-style') === 'gnome') {
            dash.show();
            return;
        }

        const hideDash =
            this._settings.get_boolean('show-center-island') &&
            this._settings.get_boolean('hide-overview-dash');

        if (hideDash)
            dash.hide();
        else
            dash.show();
    }

    _applyLayout() {
        const isGnome = this._settings.get_string('layout-style') === 'gnome';
        if (isGnome) {
            this._restoreAllTrayIndicators();
            this._restoreAllIndicators();
            if (this._notchRow?.get_parent())
                Main.layoutManager.removeChrome(this._notchRow);
            this._notchRow?.hide();
            this._visibilityController?.setIslandEnabled('notch', false);
            this._centerDock?.clearIconGeometries();
            this._unredirect?.setNeeded('monitor_' + this._mainMonitorIndex, false);
            return;
        }

        const showLeft = this._settings.get_boolean('show-left-island');
        const showCenter = this._settings.get_boolean('show-center-island');
        const showRight = this._settings.get_boolean('show-right-island');
        const anyVisible = showLeft || showCenter || showRight;

        // Option A layout: [ ● ○ | 22:29 ] | [ Apps | ⊞ ] | [ Tray · Grabación · Wi-Fi · Vol · Bat ]
        if (this._leftClockSeparator?.get_parent())
            this._leftClockSeparator.get_parent().remove_child(this._leftClockSeparator);

        if (showLeft)
            this._moveIndicatorToSection('activities', this._leftSection);
        else
            this._restoreIndicator('activities');

        if (showRight) {
            if (showLeft)
                this._leftSection.add_child(this._leftClockSeparator);
            this._moveIndicatorToSection('dateMenu', this._leftSection);
        } else {
            this._restoreIndicator('dateMenu');
        }

        // Right section: Tray + Screen Recording/Sharing + Control Center
        for (const widget of [this._trayBox, this._traySeparator]) {
            if (widget?.get_parent())
                widget.get_parent().remove_child(widget);
        }

        if (showRight) {
            this._rightSection.add_child(this._trayBox);
            this._rightSection.add_child(this._traySeparator);

            for (const auxRole of RIGHT_AUX_ROLES)
                this._moveIndicatorToSection(auxRole, this._rightSection);

            this._moveIndicatorToSection('quickSettings', this._rightSection);
        } else {
            this._restoreAllTrayIndicators();
            for (const auxRole of RIGHT_AUX_ROLES)
                this._restoreIndicator(auxRole);
            this._restoreIndicator('quickSettings');
        }
        this._syncTrayIndicators();

        const hasLeftContent = showLeft || showRight;

        // Assemble single unified notch body with subtle dividers only between active sections
        for (const part of [
            this._leftSection,
            this._leftDivider,
            this._centerDock?.actor,
            this._rightDivider,
            this._rightSection,
        ]) {
            if (part?.get_parent())
                part.get_parent().remove_child(part);
        }

        if (hasLeftContent)
            this._notchBody.add_child(this._leftSection);
        if (hasLeftContent && (showCenter || showRight))
            this._notchBody.add_child(this._leftDivider);
        if (showCenter && this._centerDock?.actor)
            this._notchBody.add_child(this._centerDock.actor);
        if (showCenter && showRight)
            this._notchBody.add_child(this._rightDivider);
        if (showRight)
            this._notchBody.add_child(this._rightSection);

        if (anyVisible) {
            if (!this._notchRow.get_parent()) {
                Main.layoutManager.addTopChrome(this._notchRow, {
                    affectsStruts: false,
                    trackFullscreen: false,
                });
                raiseAboveWindows(this._notchRow);
            }
            if (!this._visibilityController?.isIslandHidden('notch'))
                this._notchRow.show();
        } else {
            if (this._notchRow.get_parent())
                Main.layoutManager.removeChrome(this._notchRow);
            this._notchRow.hide();
        }

        this._visibilityController?.setIslandEnabled('notch', anyVisible);
    }

    _moveIndicatorToSection(role, targetBox) {
        const indicator = Main.panel?.statusArea?.[role];
        if (!indicator?.container || !targetBox)
            return;

        const container = indicator.container;

        if (!this._originals.has(role)) {
            const origParent = container.get_parent();
            const origIndex = origParent
                ? origParent.get_children().indexOf(container)
                : -1;
            const origArrowSide = indicator.menu?._boxPointer?.arrowSide ?? St.Side.TOP;
            const origArrowAlignment = indicator.menu?._arrowAlignment ?? null;

            this._originals.set(role, {
                parent: origParent,
                index: origIndex,
                yAlign: container.y_align,
                yExpand: container.y_expand,
                arrowSide: origArrowSide,
                arrowAlignment: origArrowAlignment,
            });
        }

        const currentParent = container.get_parent();
        if (currentParent)
            currentParent.remove_child(container);

        container.y_align = Clutter.ActorAlign.FILL;
        container.y_expand = true;
        targetBox.add_child(container);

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

        this._setIndicatorMenuPlacement(indicator, St.Side.BOTTOM, 0.5);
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

                this._setIndicatorMenuPlacement(indicator, saved.arrowSide, saved.arrowAlignment);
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

    _setIndicatorMenuPlacement(indicator, side, alignment = null) {
        const menu = indicator?.menu;
        const boxPointer = menu?._boxPointer;
        if (boxPointer && typeof boxPointer.updateArrowSide === 'function')
            boxPointer.updateArrowSide(side);
        if (alignment !== null && menu) {
            menu._arrowAlignment = alignment;
            if (typeof menu.setSourceAlignment === 'function')
                menu.setSourceAlignment(alignment);
            if (boxPointer && menu.sourceActor && typeof boxPointer.setPosition === 'function')
                boxPointer.setPosition(menu.sourceActor, alignment);
        }
    }

    _applyStyles() {
        const height = this._settings.get_int('island-height');
        const radius = this._settings.get_int('border-radius');
        const clampedRadius = Math.min(radius, Math.floor(height / 2));
        const opacity = this._settings.get_int('background-opacity') / 100.0;
        const showBorder = this._settings.get_boolean('show-border');
        const isFlushNotch = this._isFlushNotchMode();
        const [bgR, bgG, bgB] = this._getBgRgb();

        const borderColor = showBorder
            ? `rgba(255, 255, 255, ${NOTCH_BORDER_ALPHA})`
            : 'transparent';
        const bgRule = `background-color: rgba(${bgR}, ${bgG}, ${bgB}, ${opacity.toFixed(2)});`;

        this._notchRow.set_height(height);
        this._notchBody.set_height(height);

        if (isFlushNotch) {
            const flareSize = clampedRadius > 0
                ? Math.min(24, Math.max(10, Math.round(clampedRadius * 0.9)))
                : 0;
            const borderRule = showBorder
                ? `border-top: 1px solid ${borderColor}; border-left: none; border-right: none; border-bottom: none;`
                : 'border: none;';
            this._notchBody.set_style([
                `border-radius: ${clampedRadius}px ${clampedRadius}px 0 0;`,
                bgRule,
                'box-shadow: none;',
                borderRule,
            ].join(' '));

            const rgbaFill = [bgR / 255, bgG / 255, bgB / 255, opacity];
            updateNotchEar(this._leftEar, flareSize, rgbaFill, false, [0, 0, 0, 0]);
            updateNotchEar(this._rightEar, flareSize, rgbaFill, false, [0, 0, 0, 0]);
        } else {
            this._notchBody.set_style([
                `border-radius: ${clampedRadius}px;`,
                bgRule,
                'box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);',
                `border: 1px solid ${borderColor};`,
            ].join(' '));
            updateNotchEar(this._leftEar, 0, [0, 0, 0, 0], false, [0, 0, 0, 0]);
            updateNotchEar(this._rightEar, 0, [0, 0, 0, 0], false, [0, 0, 0, 0]);
        }

        this._centerDock?.syncButtonRadii();
    }

    _schedulePosition() {
        if (this._positionIdleId)
            return;

        this._positionIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._positionIdleId = 0;
            this._positionNotch();
            return GLib.SOURCE_REMOVE;
        });
    }

    _measureWidth(actor, fallback = 60) {
        if (!actor || !actor.visible)
            return 0;
        const [, natW] = actor.get_preferred_width(-1);
        return natW > 0 ? natW : (actor.width > 0 ? actor.width : fallback);
    }

    _positionNotch() {
        if (this._settings.get_string('layout-style') === 'gnome')
            return;

        const monitors = Main.layoutManager?.monitors;
        const monitor = monitors?.[this._mainMonitorIndex] ?? Main.layoutManager?.primaryMonitor;
        if (!monitor || !this._notchRow)
            return;

        const bottomMargin = this._getEffectiveBottomMargin();
        const sideMargin = Math.min(this._settings.get_int('side-margin'), 120);
        const unifiedHeight = this._settings.get_int('island-height');
        const radius = Math.min(this._settings.get_int('border-radius'), Math.floor(unifiedHeight / 2));
        const isFlushNotch = this._isFlushNotchMode();
        const flareSize = (isFlushNotch && radius > 0)
            ? Math.min(24, Math.max(10, Math.round(radius * 0.9)))
            : 0;

        const showLeft = this._settings.get_boolean('show-left-island');
        const showCenter = this._settings.get_boolean('show-center-island') && Boolean(this._centerDock?.actor);
        const showRight = this._settings.get_boolean('show-right-island');

        if (!showLeft && !showCenter && !showRight)
            return;

        const hasLeftContent = showLeft || showRight;
        const leftW = hasLeftContent ? this._measureWidth(this._leftSection, 110) : 0;
        const rightW = showRight ? this._measureWidth(this._rightSection, 72) : 0;
        const dividerW =
            (hasLeftContent && (showCenter || showRight) ? 14 : 0) +
            (showCenter && showRight ? 14 : 0);
        const bodyPadding = 28;
        const flareTotal = flareSize * 2;

        if (showCenter) {
            const availCenter = Math.max(
                120,
                monitor.width - sideMargin * 2 - flareTotal - leftW - rightW - dividerW - bodyPadding
            );
            this._centerDock.setAvailableWidth(availCenter);
        }

        let notchW = 0;
        let notchH = unifiedHeight;
        if (this._notchRow.visible) {
            const [, natW] = this._notchRow.get_preferred_width(-1);
            const [, natH] = this._notchRow.get_preferred_height(-1);
            notchW = natW > 0 ? natW : this._notchRow.width;
            notchH = natH > 0 ? natH : unifiedHeight;
            if (notchW > 0)
                this._lastSize = [notchW, notchH];
        } else {
            const estCenterW = showCenter ? this._centerDock.estimateWidth() : 0;
            notchW = flareTotal + bodyPadding + leftW + rightW + dividerW + estCenterW;
            notchH = unifiedHeight;
            this._lastSize = [notchW, notchH];
        }

        notchW = Math.min(notchW, monitor.width);
        const x = Math.round(monitor.x + (monitor.width - notchW) / 2);
        const y = Math.round(monitor.y + monitor.height - notchH - bottomMargin);

        if (Math.round(this._notchRow.x) !== x || Math.round(this._notchRow.y) !== y)
            this._notchRow.set_position(x, y);

        this._visibilityController?.updateIslandRect('notch', x, y, notchW, notchH);
        this._centerDock?.setRestRect(x + flareSize, y, Math.max(80, notchW - flareTotal), notchH);
        this._centerDock?.scheduleIconGeometriesUpdate();
    }
}
