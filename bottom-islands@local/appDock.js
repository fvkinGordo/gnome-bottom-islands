import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import {AppMenu} from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {raisePopupAboveIslands} from './islandVisibility.js';

const MIN_ICON_SIZE = 20;
const BUTTON_HPADDING = 14;
const APPS_SPACING = 4;
const ISLAND_HPADDING = 22;
const SEPARATOR_WIDTH = 12;

export class CenterAppDock {
    constructor(settings, onLayoutChanged, onMenuStateChanged = null) {
        this._settings = settings;
        this._onLayoutChanged = onLayoutChanged;
        this._onMenuStateChanged = onMenuStateChanged;

        this._appSystem = Shell.AppSystem.get_default();
        this._appFavorites = AppFavorites.getAppFavorites();
        this._windowTracker = Shell.WindowTracker.get_default();

        this._availableWidth = 900;
        this._effectiveIconSize = 32;
        this._lastRebuildKey = '';
        this._pendingRebuild = false;
        this._appItems = new Map();
        this._orderedItems = [];
        this._hoveredIndex = -1;
        this._rebuildIdleId = 0;
        this._focusIdleId = 0;
        this._geometryIdleId = 0;
        this._fallbackGeometryActor = null;
        this._restRect = null;
        this._isOverflowing = false;

        this.actor = new St.BoxLayout({
            name: 'bottomIslandCenter',
            style_class: 'bottom-island bottom-island-center',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._scrollView = new St.ScrollView({
            style_class: 'bottom-dock-scroll',
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER,
            overlay_scrollbars: true,
            enable_mouse_scrolling: false,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: true,
        });

        this._appsBox = new St.BoxLayout({
            style_class: 'bottom-dock-apps-box',
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: true,
        });
        this._scrollView.set_child(this._appsBox);
        this.actor.add_child(this._scrollView);

        this._showAppsSeparator = new St.Widget({
            style_class: 'bottom-island-separator',
            y_expand: true,
        });
        this.actor.add_child(this._showAppsSeparator);

        this._showAppsButton = this._createShowAppsButton();
        this.actor.add_child(this._showAppsButton);

        this._menuManager = new PopupMenu.PopupMenuManager(this.actor);

        this._tooltip = new St.Label({
            style_class: 'dash-label bottom-dock-tooltip',
            visible: false,
        });
        Main.layoutManager.addTopChrome(this._tooltip, {affectsStruts: false});

        // Horizontal scroll, visibility cleanup & leave reset for magnification
        this.actor.connectObject(
            'scroll-event', (_actor, event) => this._onScrollEvent(event),
            'leave-event', () => {
                this._setHoveredIndex(-1);
                return Clutter.EVENT_PROPAGATE;
            },
            'notify::visible', () => {
                if (!this.actor?.visible)
                    this.onBeforeHide();
            },
            this
        );
        this._scrollView.hadjustment?.connectObject(
            'notify::value', () => this.scheduleIconGeometriesUpdate(),
            this
        );

        // Live sync with favorites, running apps, windows, and focus
        this._appFavorites.connectObject(
            'changed', () => this._scheduleRebuild(),
            this
        );
        this._appSystem.connectObject(
            'app-state-changed', () => this._scheduleRebuild(),
            this
        );
        this._windowTracker.connectObject(
            'tracked-windows-changed', () => this._scheduleFocusUpdate(),
            this
        );
        global.display.connectObject(
            'notify::focus-window', () => this._scheduleFocusUpdate(),
            'window-created', () => this._scheduleRebuild(),
            this
        );

        const overviewShowApps = Main.overview?.dash?.showAppsButton;
        if (overviewShowApps) {
            overviewShowApps.connectObject(
                'notify::checked', () => this._syncShowAppsChecked(),
                this
            );
        }
        Main.overview.connectObject(
            'showing', () => this._syncShowAppsChecked(),
            'hiding', () => {
                this._hideTooltip();
                this._setHoveredIndex(-1);
                this._syncShowAppsChecked();
            },
            this
        );

        this._rebuild();
    }

    destroy() {
        if (this._rebuildIdleId) {
            GLib.source_remove(this._rebuildIdleId);
            this._rebuildIdleId = 0;
        }
        if (this._focusIdleId) {
            GLib.source_remove(this._focusIdleId);
            this._focusIdleId = 0;
        }
        if (this._geometryIdleId) {
            GLib.source_remove(this._geometryIdleId);
            this._geometryIdleId = 0;
        }

        this.clearIconGeometries();

        this._appFavorites.disconnectObject(this);
        this._appSystem.disconnectObject(this);
        this._windowTracker.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.overview?.dash?.showAppsButton?.disconnectObject(this);
        this._scrollView?.hadjustment?.disconnectObject(this);
        this.actor?.disconnectObject(this);

        this._clearAppButtons();

        if (this._tooltip) {
            Main.layoutManager.removeChrome(this._tooltip);
            this._tooltip.destroy();
            this._tooltip = null;
        }

        this._menuManager = null;

        if (this.actor) {
            if (this.actor.get_parent())
                Main.layoutManager.removeChrome(this.actor);
            this.actor.destroy();
            this.actor = null;
        }
    }

    resetMagnification() {
        this._setHoveredIndex(-1);
    }

    onBeforeHide() {
        this._hideTooltip();
        this._setHoveredIndex(-1);
    }

    estimateWidth() {
        const {favorites, unpinnedRunning} = this._getOrderedApps();
        const totalApps = favorites.length + unpinnedRunning.length;
        const hasDivider = favorites.length > 0 && unpinnedRunning.length > 0;
        const metrics = this._computeLayoutMetrics(totalApps, hasDivider);

        if (metrics.overflowing)
            return this._availableWidth;

        const showAppsWidth = metrics.showAppsBtn
            ? (Math.min(metrics.effectiveIconSize, 26) + BUTTON_HPADDING + (totalApps > 0 ? SEPARATOR_WIDTH : 0))
            : 0;
        const dividerWidth = hasDivider ? SEPARATOR_WIDTH : 0;
        const spacingTotal = Math.max(0, totalApps - 1) * APPS_SPACING;
        const appsWidth = totalApps * (metrics.effectiveIconSize + BUTTON_HPADDING) + spacingTotal;
        return Math.min(this._availableWidth, Math.max(48, ISLAND_HPADDING + showAppsWidth + dividerWidth + appsWidth));
    }

    setAvailableWidth(availableWidth) {
        const clamped = Math.max(120, Math.floor(availableWidth));
        if (Math.abs(clamped - this._availableWidth) < 2)
            return;

        this._availableWidth = clamped;
        this._applyResponsiveSizing();
    }

    refresh() {
        this._scheduleRebuild(true);
    }

    setFallbackGeometryActor(actor) {
        this._fallbackGeometryActor = actor;
    }

    setRestRect(x, y, width, height) {
        this._restRect = new Mtk.Rectangle({
            x: Math.round(x),
            y: Math.round(y),
            width: Math.round(width),
            height: Math.round(height),
        });
    }

    hasOpenMenu() {
        for (const item of this._appItems.values()) {
            if (item.menu?.isOpen)
                return true;
        }
        return false;
    }

    scheduleIconGeometriesUpdate() {
        if (this._geometryIdleId)
            return;

        this._geometryIdleId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            this._geometryIdleId = 0;
            this.updateIconGeometries();
            return GLib.SOURCE_REMOVE;
        });
    }

    updateIconGeometries() {
        if (!this.actor)
            return;

        const handledWindows = new Set();
        const dockAtRest = this.actor.visible && this.actor.mapped &&
            Math.abs(this.actor.translation_y) < 2;

        if (dockAtRest && this._scrollView?.mapped) {
            const [svX] = this._scrollView.get_transformed_position();
            const [svW] = this._scrollView.get_transformed_size();

            for (const {app, button} of this._appItems.values()) {
                if (!button.mapped)
                    continue;

                const [rawX, rawY] = button.get_transformed_position();
                const [bw, bh] = button.get_transformed_size();
                if (bw <= 0 || bh <= 0)
                    continue;

                let x = rawX;
                if (svW > 0)
                    x = Math.max(svX, Math.min(rawX, svX + svW - bw));

                const rect = new Mtk.Rectangle({
                    x: Math.round(x),
                    y: Math.round(rawY),
                    width: Math.round(bw),
                    height: Math.round(bh),
                });

                for (const win of app.get_windows()) {
                    win.set_icon_geometry(rect);
                    handledWindows.add(win);
                }
            }
        } else if (this._restRect) {
            for (const winActor of global.get_window_actors()) {
                const win = winActor.meta_window;
                if (!win)
                    continue;
                const [hasGeom] = win.get_icon_geometry();
                if (!hasGeom)
                    win.set_icon_geometry(this._restRect);
            }
            return;
        }

        let fallbackRect = this._restRect;
        if (!fallbackRect && this._fallbackGeometryActor?.mapped) {
            const [fx, fy] = this._fallbackGeometryActor.get_transformed_position();
            const [fw, fh] = this._fallbackGeometryActor.get_transformed_size();
            if (fw > 0 && fh > 0) {
                fallbackRect = new Mtk.Rectangle({
                    x: Math.round(fx),
                    y: Math.round(fy),
                    width: Math.round(fw),
                    height: Math.round(fh),
                });
            }
        }

        for (const winActor of global.get_window_actors()) {
            const win = winActor.meta_window;
            if (!win || handledWindows.has(win))
                continue;
            win.set_icon_geometry(fallbackRect);
        }
    }

    clearIconGeometries() {
        for (const winActor of global.get_window_actors())
            winActor.meta_window?.set_icon_geometry(null);
    }

    _scheduleRebuild(force = false) {
        if (force)
            this._forceRebuild = true;
        if (this._rebuildIdleId)
            return;

        this._rebuildIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildIdleId = 0;
            const shouldForce = Boolean(this._forceRebuild);
            this._forceRebuild = false;
            this._rebuild(shouldForce);
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleFocusUpdate() {
        if (this._focusIdleId)
            return;

        this._focusIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._focusIdleId = 0;
            this._updateAllIndicators();
            return GLib.SOURCE_REMOVE;
        });
    }

    _getOrderedApps() {
        const favorites = this._appFavorites.getFavorites();
        const favIds = new Set(favorites.map(app => app.get_id()));
        const showUnpinned = this._settings.get_boolean('show-running-unpinned');

        const unpinnedRunning = [];
        if (showUnpinned) {
            for (const app of this._appSystem.get_running()) {
                if (!favIds.has(app.get_id()) && this._hasDisplayableWindows(app))
                    unpinnedRunning.push(app);
            }
        }

        return {favorites, unpinnedRunning};
    }

    _hasDisplayableWindows(app) {
        const windows = app.get_windows();
        return windows.some(w => !w.is_skip_taskbar());
    }

    _computeLayoutMetrics(appCount, hasRunningDivider) {
        const islandHeight = this._settings.get_int('island-height');
        const desiredIconSize = this._settings.get_int('icon-size');
        const showAppsBtn = this._settings.get_boolean('show-apps-button');

        // Fit comfortably inside the unified outer border-box height (including padding, dots & hover zoom)
        const maxFittingIcon = Math.max(MIN_ICON_SIZE, islandHeight - 20);
        const baseIconSize = Math.min(desiredIconSize, maxFittingIcon);

        const showAppsWidth = showAppsBtn
            ? (Math.min(baseIconSize, 26) + BUTTON_HPADDING + SEPARATOR_WIDTH)
            : 0;
        const dividerWidth = hasRunningDivider ? SEPARATOR_WIDTH : 0;
        const fixedOverhead = ISLAND_HPADDING + showAppsWidth + dividerWidth;

        const spacingTotal = Math.max(0, appCount - 1) * APPS_SPACING;
        const neededAtBase = fixedOverhead + appCount * (baseIconSize + BUTTON_HPADDING) + spacingTotal;

        let effectiveIconSize = baseIconSize;
        let scrollWidth = -1;
        let overflowing = false;

        if (appCount > 0 && neededAtBase > this._availableWidth) {
            const availForButtons = this._availableWidth - fixedOverhead - spacingTotal;
            const maxSlot = Math.floor(availForButtons / appCount);
            const shrunk = Math.max(MIN_ICON_SIZE, Math.min(baseIconSize, maxSlot - BUTTON_HPADDING));
            effectiveIconSize = shrunk;

            const neededAtShrunk = fixedOverhead + appCount * (shrunk + BUTTON_HPADDING) + spacingTotal;
            if (neededAtShrunk > this._availableWidth) {
                overflowing = true;
                scrollWidth = Math.max(60, this._availableWidth - ISLAND_HPADDING - showAppsWidth);
            }
        }

        return {effectiveIconSize, scrollWidth, overflowing, showAppsBtn, islandHeight};
    }

    _applyResponsiveSizing() {
        const {favorites, unpinnedRunning} = this._getOrderedApps();
        const totalApps = favorites.length + unpinnedRunning.length;
        const hasDivider = favorites.length > 0 && unpinnedRunning.length > 0;

        const metrics = this._computeLayoutMetrics(totalApps, hasDivider);
        this._isOverflowing = metrics.overflowing;

        if (metrics.scrollWidth > 0)
            this._scrollView.set_width(metrics.scrollWidth);
        else
            this._scrollView.set_width(-1);

        if (metrics.effectiveIconSize !== this._effectiveIconSize) {
            this._effectiveIconSize = metrics.effectiveIconSize;
            this._rebuild();
            return;
        }

        this._onLayoutChanged?.();
    }

    _clearAppButtons() {
        this._hideTooltip();
        this._hoveredIndex = -1;
        for (const item of this._appItems.values()) {
            if (item.menu) {
                this._menuManager?.removeMenu(item.menu);
                item.menu.destroy();
                item.menu = null;
            }
        }
        this._appItems.clear();
        this._orderedItems = [];
        this._appsBox?.destroy_all_children();
    }

    _rebuild(force = false) {
        if (!this.actor)
            return;

        const {favorites, unpinnedRunning} = this._getOrderedApps();
        const totalApps = favorites.length + unpinnedRunning.length;
        const hasDivider = favorites.length > 0 && unpinnedRunning.length > 0;

        const metrics = this._computeLayoutMetrics(totalApps, hasDivider);
        const nextKey = [
            favorites.map(a => a.get_id()).join(','),
            unpinnedRunning.map(a => a.get_id()).join(','),
            metrics.effectiveIconSize,
            metrics.showAppsBtn ? 1 : 0,
        ].join('|');

        this._isOverflowing = metrics.overflowing;
        if (metrics.scrollWidth > 0)
            this._scrollView.set_width(metrics.scrollWidth);
        else
            this._scrollView.set_width(-1);

        // Avoid destroying buttons, closing menus, or resetting scroll if app list & icon size didn't change
        if (!force && nextKey === this._lastRebuildKey) {
            this._updateAllIndicators();
            this._syncShowAppsChecked();
            this._onLayoutChanged?.();
            return;
        }

        // Never destroy an active right-click AppMenu underneath the user; defer rebuild until it closes
        if (!force && this.hasOpenMenu()) {
            this._pendingRebuild = true;
            this._updateAllIndicators();
            return;
        }

        const savedScroll = this._scrollView?.hadjustment?.value ?? 0;

        this._clearAppButtons();
        this._pendingRebuild = false;
        this._lastRebuildKey = nextKey;
        this._effectiveIconSize = metrics.effectiveIconSize;

        for (const app of favorites)
            this._addAppButton(app, metrics.effectiveIconSize);

        if (hasDivider) {
            const sep = new St.Widget({
                style_class: 'bottom-island-separator bottom-dock-apps-separator',
                y_expand: true,
            });
            this._appsBox.add_child(sep);
        }

        for (const app of unpinnedRunning)
            this._addAppButton(app, metrics.effectiveIconSize);

        this._showAppsSeparator.visible = metrics.showAppsBtn && totalApps > 0;
        this._showAppsButton.visible = metrics.showAppsBtn;
        const gridIconSize = Math.max(18, Math.min(metrics.effectiveIconSize - 4, 24));
        if (this._showAppsIcon)
            this._showAppsIcon.icon_size = gridIconSize;

        if (metrics.scrollWidth > 0) {
            this._scrollView.set_width(metrics.scrollWidth);
            if (savedScroll > 0 && this._scrollView.hadjustment) {
                const adj = this._scrollView.hadjustment;
                const maxVal = Math.max(0, adj.upper - adj.page_size);
                adj.value = Math.min(savedScroll, maxVal);
            }
        } else {
            this._scrollView.set_width(-1);
        }

        this._updateAllIndicators();
        this._syncShowAppsChecked();
        this._onLayoutChanged?.();
        this.scheduleIconGeometriesUpdate();
    }

    _addAppButton(app, iconSize) {
        const buttonMask = (St.ButtonMask.PRIMARY ?? St.ButtonMask.ONE) |
            (St.ButtonMask.MIDDLE ?? St.ButtonMask.TWO);

        const button = new St.Button({
            style_class: 'bottom-dock-app-button',
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: buttonMask,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'bottom-dock-app-content',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const iconActor = app.create_icon_texture(iconSize);
        const iconBin = new St.Bin({
            child: iconActor,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            pivot_point: new Graphene.Point({x: 0.5, y: 0.5}),
        });

        const indicatorsBox = new St.BoxLayout({
            style_class: 'bottom-dock-indicators',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
        });

        content.add_child(iconBin);
        content.add_child(indicatorsBox);
        button.set_child(content);

        const itemIndex = this._orderedItems.length;
        const item = {app, button, iconBin, indicatorsBox, menu: null, index: itemIndex};
        this._appItems.set(app.get_id(), item);
        this._orderedItems.push(item);

        button.connect('clicked', (_btn, clickedButton) => {
            this._hideTooltip();
            this._activateApp(app, clickedButton);
        });

        const rightClick = new Clutter.ClickGesture({
            required_button: Clutter.BUTTON_SECONDARY,
            recognize_on_press: true,
        });
        rightClick.connect('recognize', () => {
            this._hideTooltip();
            this._openAppMenu(item);
        });
        button.add_action(rightClick);

        button.connect('notify::hover', () => {
            if (button.hover) {
                if (this._settings.get_boolean('dock-magnification'))
                    this._setHoveredIndex(item.index);
                if (!item.menu || !item.menu.isOpen)
                    this._showTooltip(button, app.get_name());
            } else {
                this._hideTooltip();
                if (this._hoveredIndex === item.index)
                    this._setHoveredIndex(-1);
            }
        });

        this._appsBox.add_child(button);
    }

    _setHoveredIndex(idx) {
        if (this._hoveredIndex === idx)
            return;

        this._hoveredIndex = idx;
        const useMag = this._settings.get_boolean('dock-magnification');

        for (let i = 0; i < this._orderedItems.length; i++) {
            const {iconBin} = this._orderedItems[i];
            if (!iconBin)
                continue;

            let targetScale = 1.0;
            let targetLift = 0;

            if (useMag && idx >= 0) {
                const dist = Math.abs(i - idx);
                if (dist === 0) {
                    targetScale = 1.14;
                    targetLift = -1;
                } else if (dist === 1) {
                    targetScale = 1.06;
                    targetLift = 0;
                }
            }

            iconBin.ease({
                scale_x: targetScale,
                scale_y: targetScale,
                translation_y: targetLift,
                duration: 135,
                mode: targetScale > 1.10
                    ? Clutter.AnimationMode.EASE_OUT_BACK
                    : Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    _createShowAppsButton() {
        const button = new St.Button({
            style_class: 'bottom-dock-app-button bottom-dock-show-apps',
            reactive: true,
            can_focus: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._showAppsIcon = new St.Icon({
            icon_name: 'view-app-grid-symbolic',
            icon_size: 22,
            style_class: 'bottom-dock-show-apps-icon',
            pivot_point: new Graphene.Point({x: 0.5, y: 0.5}),
        });
        button.set_child(this._showAppsIcon);

        button.connect('clicked', () => {
            this._hideTooltip();
            if (Main.overview.visible && Main.overview.dash?.showAppsButton?.checked)
                Main.overview.hide();
            else
                Main.overview.showApps();
        });

        button.connect('notify::hover', () => {
            if (button.hover) {
                this._setHoveredIndex(-1);
                this._showTooltip(button, 'Mostrar aplicaciones');
                if (this._settings.get_boolean('dock-magnification')) {
                    this._showAppsIcon.ease({
                        scale_x: 1.16,
                        scale_y: 1.16,
                        duration: 130,
                        mode: Clutter.AnimationMode.EASE_OUT_BACK,
                    });
                }
            } else {
                this._hideTooltip();
                this._showAppsIcon.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    duration: 130,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            }
        });

        return button;
    }

    _syncShowAppsChecked() {
        if (!this._showAppsButton)
            return;

        const isChecked = Boolean(
            Main.overview?.visible && Main.overview?.dash?.showAppsButton?.checked
        );
        if (isChecked)
            this._showAppsButton.add_style_pseudo_class('checked');
        else
            this._showAppsButton.remove_style_pseudo_class('checked');
    }

    _activateApp(app, clickedButton) {
        const event = Clutter.get_current_event();
        const modifiers = event ? event.get_state() : 0;
        const isCtrl = (modifiers & Clutter.ModifierType.CONTROL_MASK) !== 0;
        const isMiddle = clickedButton === Clutter.BUTTON_MIDDLE;

        if ((isMiddle || isCtrl) && app.can_open_new_window()) {
            app.open_new_window(-1);
            Main.overview.hide();
            return;
        }

        const windows = app.get_windows().filter(w => !w.is_skip_taskbar());
        if (windows.length === 0) {
            app.open_new_window(-1);
            Main.overview.hide();
            return;
        }

        const focusWin = global.display.focus_window;
        const focusedIdx = windows.indexOf(focusWin);
        const clickMinimize = this._settings.get_boolean('click-minimize');

        if (Main.overview.visible) {
            Main.activateWindow(windows[0]);
            Main.overview.hide();
            return;
        }

        if (windows.length === 1) {
            const win = windows[0];
            if (focusedIdx === 0 && clickMinimize && !win.minimized)
                win.minimize();
            else
                Main.activateWindow(win);
            return;
        }

        // Sort by stable window ID so repeated clicks cycle cleanly through 3+ windows (A -> B -> C -> A)
        const stableWindows = [...windows].sort((a, b) => a.get_id() - b.get_id());
        const stableFocusedIdx = stableWindows.indexOf(focusWin);

        if (stableFocusedIdx === -1) {
            // Focus most recently used window first
            Main.activateWindow(windows[0]);
        } else {
            const nextWin = stableWindows[(stableFocusedIdx + 1) % stableWindows.length];
            Main.activateWindow(nextWin);
        }
    }

    _openAppMenu(item) {
        if (!item.menu) {
            item.menu = new AppMenu(item.button, St.Side.BOTTOM, {
                favoritesSection: true,
                showSingleWindows: true,
            });
            item.menu.setApp(item.app);
            item.menu.connect('open-state-changed', (_menu, isOpen) => {
                if (isOpen) {
                    item.button.add_style_pseudo_class('checked');
                    raisePopupAboveIslands(item.menu.actor);
                } else {
                    item.button.remove_style_pseudo_class('checked');
                    if (this._pendingRebuild) {
                        this._pendingRebuild = false;
                        this._scheduleRebuild();
                    }
                }
                this._onMenuStateChanged?.();
            });

            Main.uiGroup.add_child(item.menu.actor);
            this._menuManager.addMenu(item.menu);
        }

        item.menu.toggle();
    }

    _updateAllIndicators() {
        const focusWin = global.display.focus_window;

        for (const {app, button, indicatorsBox} of this._appItems.values()) {
            const windows = app.get_windows().filter(w => !w.is_skip_taskbar());
            const isRunning = windows.length > 0;
            const isFocused = isRunning && windows.includes(focusWin);

            if (isFocused)
                button.add_style_class_name('focused');
            else
                button.remove_style_class_name('focused');

            if (isRunning)
                button.add_style_class_name('running');
            else
                button.remove_style_class_name('running');

            indicatorsBox.destroy_all_children();

            if (isRunning) {
                const dotCount = Math.min(windows.length, 4);
                for (let i = 0; i < dotCount; i++) {
                    const dot = new St.Widget({
                        style_class: isFocused
                            ? 'bottom-dock-dot focused'
                            : 'bottom-dock-dot',
                    });
                    indicatorsBox.add_child(dot);
                }
            } else {
                const spacer = new St.Widget({
                    style_class: 'bottom-dock-dot-placeholder',
                });
                indicatorsBox.add_child(spacer);
            }
        }

        this.scheduleIconGeometriesUpdate();
    }

    _onScrollEvent(event) {
        if (!this._isOverflowing)
            return Clutter.EVENT_PROPAGATE;

        const adj = this._scrollView?.hadjustment;
        if (!adj)
            return Clutter.EVENT_PROPAGATE;

        const direction = event.get_scroll_direction();
        let delta = 0;

        if (direction === Clutter.ScrollDirection.UP ||
            direction === Clutter.ScrollDirection.LEFT) {
            delta = -64;
        } else if (direction === Clutter.ScrollDirection.DOWN ||
                   direction === Clutter.ScrollDirection.RIGHT) {
            delta = 64;
        } else if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [dx, dy] = event.get_scroll_delta();
            delta = (Math.abs(dx) > Math.abs(dy) ? dx : dy) * 48;
        }

        if (delta !== 0) {
            const maxVal = Math.max(0, adj.upper - adj.page_size);
            adj.value = Math.max(0, Math.min(maxVal, adj.value + delta));
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _showTooltip(sourceActor, text) {
        if (!this._tooltip || !text)
            return;

        this._tooltip.set_text(text);
        raisePopupAboveIslands(this._tooltip);
        this._tooltip.show();

        const [stageX, stageY] = sourceActor.get_transformed_position();
        const [itemW] = sourceActor.get_transformed_size();
        const [, labelW] = this._tooltip.get_preferred_width(-1);
        const [, labelH] = this._tooltip.get_preferred_height(-1);

        const monitor = Main.layoutManager.primaryMonitor;
        const minX = monitor ? monitor.x + 6 : 6;
        const maxX = monitor ? monitor.x + monitor.width - labelW - 6 : global.stage.width - labelW - 6;

        const x = Math.round(Math.max(minX, Math.min(maxX, stageX + (itemW - labelW) / 2)));
        const y = Math.round(stageY - labelH - 14);

        this._tooltip.set_position(x, y);
    }

    _hideTooltip() {
        this._tooltip?.hide();
    }
}
