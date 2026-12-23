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
const BUTTON_HPADDING = 10;
const APPS_SPACING = 4;
const ISLAND_HPADDING = 4;
const SEPARATOR_WIDTH = 12;
const SCROLL_BTNS_WIDTH = 44;
const SCROLL_STEP_PX = 140;
const DRAG_THRESHOLD_PX = 10;
const TOOLTIP_SWITCH_MS = 60;

export class CenterAppDock {
    constructor(settings, onLayoutChanged, onMenuStateChanged = null, options = {}) {
        this._settings = settings;
        this._onLayoutChanged = onLayoutChanged;
        this._onMenuStateChanged = onMenuStateChanged;
        this._monitorIndex = options.monitorIndex ?? Main.layoutManager.primaryIndex;
        this._scopeGeometriesToMonitor = Boolean(options.scopeGeometriesToMonitor);

        this._appSystem = Shell.AppSystem.get_default();
        this._appFavorites = AppFavorites.getAppFavorites();
        this._windowTracker = Shell.WindowTracker.get_default();

        this._availableWidth = 900;
        this._effectiveIconSize = 32;
        this._lastRebuildKey = '';
        this._pendingRebuild = false;
        this._forceRebuild = false;
        this._appItems = new Map();
        this._orderedItems = [];
        this._favoriteItems = [];
        this._hoveredIndex = -1;
        this._rebuildIdleId = 0;
        this._focusIdleId = 0;
        this._geometryIdleId = 0;
        this._tooltipTimerId = 0;
        this._fallbackGeometryActor = null;
        this._restRect = null;
        this._isOverflowing = false;
        this._destroyed = false;

        // Drag & Drop state for live favorite reordering
        this._dragState = null;
        this._dragCaptureId = 0;
        this._lastDragEndUs = 0;

        this.actor = new St.BoxLayout({
            name: `bottomNotchCenter_${this._monitorIndex}`,
            style_class: 'bottom-notch-section bottom-notch-center',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.FILL,
            y_expand: true,
        });

        this._scrollLeftBtn = this._createScrollButton('pan-start-symbolic', -SCROLL_STEP_PX);
        this.actor.add_child(this._scrollLeftBtn);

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

        this._scrollRightBtn = this._createScrollButton('pan-end-symbolic', SCROLL_STEP_PX);
        this.actor.add_child(this._scrollRightBtn);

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
                this._hideTooltip();
                return Clutter.EVENT_PROPAGATE;
            },
            'notify::visible', () => {
                if (!this.actor?.visible)
                    this.onBeforeHide();
            },
            this
        );
        this._scrollViewDestroyed = false;
        this._hadjustment = this._scrollView.hadjustment;
        this._hadjSignalIds = [];
        this._scrollView.connectObject(
            'destroy', () => {
                this._scrollViewDestroyed = true;
                this._hadjustment = null;
                this._hadjSignalIds = [];
            },
            this
        );
        if (this._hadjustment) {
            this._hadjSignalIds.push(
                this._hadjustment.connect('notify::value', () => {
                    this._updateScrollButtonsState();
                    this.scheduleIconGeometriesUpdate();
                }),
                this._hadjustment.connect('notify::upper', () => this._updateScrollButtonsState()),
                this._hadjustment.connect('notify::page-size', () => this._updateScrollButtonsState())
            );
        }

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
                this._cancelDrag();
                this._hideTooltip();
                this._setHoveredIndex(-1);
                this._syncShowAppsChecked();
            },
            this
        );

        this._rebuild(true);
    }

    setMonitorConfig(monitorIndex, scopeGeometriesToMonitor) {
        this._monitorIndex = monitorIndex;
        this._scopeGeometriesToMonitor = Boolean(scopeGeometriesToMonitor);
        this.scheduleIconGeometriesUpdate();
    }

    _getMonitor() {
        const monitors = Main.layoutManager?.monitors;
        if (!monitors || monitors.length === 0)
            return null;
        if (this._monitorIndex >= 0 && this._monitorIndex < monitors.length)
            return monitors[this._monitorIndex];
        return Main.layoutManager.primaryMonitor ?? null;
    }

    destroy() {
        this._destroyed = true;
        this._cancelDrag();
        this._cancelTooltipTimer();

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

        if (!this._scopeGeometriesToMonitor)
            this.clearIconGeometries();
        else
            this.clearMonitorIconGeometries();

        this._appFavorites.disconnectObject(this);
        this._appSystem.disconnectObject(this);
        this._windowTracker.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.overview?.dash?.showAppsButton?.disconnectObject(this);
        if (!this._scrollViewDestroyed && this._hadjustment) {
            for (const sid of this._hadjSignalIds ?? []) {
                try {
                    this._hadjustment.disconnect(sid);
                } catch (_e) {
                    // Adjustment may already be disposed during Shell shutdown
                }
            }
        }
        this._hadjSignalIds = [];
        this._hadjustment = null;
        this._scrollView?.disconnectObject(this);
        this.actor?.disconnectObject(this);

        this._clearAppButtons();

        if (this._tooltip) {
            Main.layoutManager.removeChrome(this._tooltip);
            this._tooltip.destroy();
            this._tooltip = null;
        }

        this._menuManager = null;

        if (this.actor) {
            const parent = this.actor.get_parent();
            if (parent === Main.uiGroup)
                Main.layoutManager.removeChrome(this.actor);
            else if (parent)
                parent.remove_child(this.actor);
            this.actor.destroy();
            this.actor = null;
        }
    }

    resetMagnification() {
        this._setHoveredIndex(-1);
    }

    _computeInnerButtonRadius() {
        const height = this._settings.get_int('island-height');
        const outerRadius = Math.min(
            this._settings.get_int('border-radius'),
            Math.floor(height / 2)
        );
        // Concentric rounded-rectangle corners matching the notch top radius (e.g. 20px outer -> 12px inner)
        return Math.max(4, outerRadius - 8);
    }

    syncButtonRadii() {
        const r = this._computeInnerButtonRadius();
        const style = `border-radius: ${r}px;`;
        for (const item of this._orderedItems)
            item.button?.set_style(style);
        this._showAppsButton?.set_style(style);
    }

    onBeforeHide() {
        this._cancelDrag();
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
        if (this._dragState?.active)
            return true;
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

    _shouldHandleWindowGeometry(win) {
        if (!win)
            return false;
        if (!this._scopeGeometriesToMonitor)
            return true;
        return win.get_monitor() === this._monitorIndex;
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
                    if (!this._shouldHandleWindowGeometry(win))
                        continue;
                    win.set_icon_geometry(rect);
                    handledWindows.add(win);
                }
            }
        } else if (this._restRect) {
            for (const winActor of global.get_window_actors()) {
                const win = winActor.meta_window;
                if (!this._shouldHandleWindowGeometry(win))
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
            if (!this._shouldHandleWindowGeometry(win) || handledWindows.has(win))
                continue;
            win.set_icon_geometry(fallbackRect);
        }
    }

    clearIconGeometries() {
        for (const winActor of global.get_window_actors())
            winActor.meta_window?.set_icon_geometry(null);
    }

    clearMonitorIconGeometries() {
        for (const winActor of global.get_window_actors()) {
            const win = winActor.meta_window;
            if (win && win.get_monitor() === this._monitorIndex)
                win.set_icon_geometry(null);
        }
    }

    _createScrollButton(iconName, stepPx) {
        const btn = new St.Button({
            style_class: 'bottom-dock-scroll-btn',
            reactive: true,
            can_focus: false,
            track_hover: true,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        btn.set_child(new St.Icon({
            icon_name: iconName,
            icon_size: 14,
        }));
        btn.connect('clicked', () => this._scrollBy(stepPx));
        return btn;
    }

    _scrollBy(deltaPx) {
        const adj = this._scrollView?.hadjustment;
        if (!adj)
            return;

        const maxVal = Math.max(0, adj.upper - adj.page_size);
        const target = Math.max(0, Math.min(maxVal, adj.value + deltaPx));
        adj.ease(target, {
            duration: 150,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _updateScrollButtonsState() {
        if (this._destroyed || this._scrollViewDestroyed || !this._scrollLeftBtn || !this._scrollRightBtn)
            return;

        if (!this._isOverflowing) {
            this._scrollLeftBtn.hide();
            this._scrollRightBtn.hide();
            return;
        }

        this._scrollLeftBtn.show();
        this._scrollRightBtn.show();

        const adj = this._scrollView?.hadjustment;
        if (!adj)
            return;

        const maxVal = Math.max(0, adj.upper - adj.page_size);
        const atStart = adj.value <= 1;
        const atEnd = adj.value >= maxVal - 1;

        if (atStart)
            this._scrollLeftBtn.add_style_class_name('disabled');
        else
            this._scrollLeftBtn.remove_style_class_name('disabled');

        if (atEnd)
            this._scrollRightBtn.add_style_class_name('disabled');
        else
            this._scrollRightBtn.remove_style_class_name('disabled');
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

        // Fit comfortably inside the unified macOS Dock height (including padding, dot & magnification)
        const maxFittingIcon = Math.max(MIN_ICON_SIZE, islandHeight - 18);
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
                scrollWidth = Math.max(
                    60,
                    this._availableWidth - ISLAND_HPADDING - showAppsWidth - SCROLL_BTNS_WIDTH
                );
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

        this._updateScrollButtonsState();

        if (metrics.effectiveIconSize !== this._effectiveIconSize) {
            this._effectiveIconSize = metrics.effectiveIconSize;
            this._rebuild();
            return;
        }

        this._onLayoutChanged?.();
    }

    _clearAppButtons() {
        this._cancelDrag();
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
        this._favoriteItems = [];
        this._appsBox?.destroy_all_children();
    }

    _rebuild(force = false) {
        if (this._destroyed || this._scrollViewDestroyed || !this.actor)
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
        this._updateScrollButtonsState();

        if (!force && nextKey === this._lastRebuildKey) {
            this._updateAllIndicators();
            this._syncShowAppsChecked();
            this._onLayoutChanged?.();
            return;
        }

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

        for (let i = 0; i < favorites.length; i++)
            this._addAppButton(favorites[i], metrics.effectiveIconSize, true, i);

        if (hasDivider) {
            const sep = new St.Widget({
                style_class: 'bottom-island-separator bottom-dock-apps-separator',
                y_expand: true,
            });
            this._appsBox.add_child(sep);
        }

        for (const app of unpinnedRunning)
            this._addAppButton(app, metrics.effectiveIconSize, false, -1);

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

        this._updateScrollButtonsState();
        this._updateAllIndicators();
        this.syncButtonRadii();
        this._syncShowAppsChecked();
        this._onLayoutChanged?.();
        this.scheduleIconGeometriesUpdate();
    }

    _addAppButton(app, iconSize, isFavorite, favIndex) {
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
        const item = {
            app,
            button,
            iconBin,
            indicatorsBox,
            menu: null,
            index: itemIndex,
            isFavorite,
            favIndex,
            iconSize,
        };
        this._appItems.set(app.get_id(), item);
        this._orderedItems.push(item);
        if (isFavorite)
            this._favoriteItems.push(item);

        button.connect('clicked', (_btn, clickedButton) => {
            // Suppress stray click immediately after finishing a drag reorder
            if (GLib.get_monotonic_time() - this._lastDragEndUs < 220000)
                return;
            this._hideTooltip();
            this._pulseIconClick(iconBin);
            this._activateApp(app, clickedButton);
        });

        if (isFavorite) {
            button.connect('button-press-event', (_btn, event) => {
                if (event.get_button() === Clutter.BUTTON_PRIMARY &&
                    this._favoriteItems.length > 1) {
                    const [x, y] = event.get_coords();
                    this._prepareDrag(item, x, y);
                }
                return Clutter.EVENT_PROPAGATE;
            });
        }

        const rightClick = new Clutter.ClickGesture({
            required_button: Clutter.BUTTON_SECONDARY,
            recognize_on_press: true,
        });
        rightClick.connect('recognize', () => {
            this._cancelDrag();
            this._hideTooltip();
            this._openAppMenu(item);
        });
        button.add_action(rightClick);

        button.connect('notify::hover', () => {
            if (this._dragState?.active)
                return;

            if (button.hover) {
                if (this._settings.get_boolean('dock-magnification'))
                    this._setHoveredIndex(item.index);
                if (!item.menu || !item.menu.isOpen)
                    this._scheduleTooltip(button, app.get_name());
            } else {
                this._hideTooltip();
                if (this._hoveredIndex === item.index)
                    this._setHoveredIndex(-1);
            }
        });

        this._appsBox.add_child(button);
    }

    // --- Drag & Drop favorite reordering ---

    _prepareDrag(item, startX, startY) {
        this._cancelDrag();

        this._dragState = {
            item,
            startX,
            startY,
            active: false,
            ghost: null,
            origCenters: [],
            slotStep: item.iconSize + BUTTON_HPADDING + APPS_SPACING,
            dockCenterY: startY,
            targetIndex: item.favIndex,
        };

        this._dragCaptureId = global.stage.connect('captured-event', (_stage, event) => {
            return this._onDragStageEvent(event);
        });
    }

    _onDragStageEvent(event) {
        const state = this._dragState;
        if (!state)
            return Clutter.EVENT_PROPAGATE;

        const type = event.type();

        if (type === Clutter.EventType.KEY_PRESS &&
            event.get_key_symbol() === Clutter.KEY_Escape) {
            this._cancelDrag();
            return Clutter.EVENT_STOP;
        }

        if (type === Clutter.EventType.MOTION) {
            const [x, y] = event.get_coords();
            if (!state.active) {
                if (Math.hypot(x - state.startX, y - state.startY) < DRAG_THRESHOLD_PX)
                    return Clutter.EVENT_PROPAGATE;

                this._activateDragVisuals(state, x, y);
            }

            this._updateDragPosition(state, x, y);
            return Clutter.EVENT_STOP;
        }

        if (type === Clutter.EventType.BUTTON_RELEASE) {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;

            const wasActive = state.active;
            const appId = state.item.app.get_id();
            const origIdx = state.item.favIndex;
            const targetIdx = state.targetIndex;

            this._cancelDrag();

            if (wasActive) {
                this._lastDragEndUs = GLib.get_monotonic_time();
                if (targetIdx !== origIdx && targetIdx >= 0 && targetIdx < this._favoriteItems.length)
                    this._appFavorites.moveFavoriteToPos(appId, targetIdx);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _activateDragVisuals(state, x, y) {
        state.active = true;
        this._hideTooltip();
        this._setHoveredIndex(-1);

        // Snapshot resting horizontal slot centers once before shifting so transitions never jitter
        const centers = [];
        for (const fav of this._favoriteItems) {
            const [bx, by] = fav.button.get_transformed_position();
            const [bw, bh] = fav.button.get_transformed_size();
            centers.push(bx + bw / 2);
            if (fav === state.item)
                state.dockCenterY = by + bh / 2;
        }
        state.origCenters = centers;
        if (centers.length >= 2) {
            const delta = centers[1] - centers[0];
            if (delta > 10)
                state.slotStep = delta;
        }

        // Turn original button into a subtle target-slot pill while the lifted ghost follows the cursor
        state.item.button.add_style_class_name('dragging-slot');
        state.item.iconBin.opacity = 0;
        state.item.indicatorsBox.opacity = 0;

        const ghostSize = Math.round(state.item.iconSize * 1.12);
        const ghost = new St.Bin({
            style_class: 'bottom-dock-drag-ghost',
            child: state.item.app.create_icon_texture(ghostSize),
            opacity: 245,
            reactive: false,
        });
        Main.uiGroup.add_child(ghost);
        raisePopupAboveIslands(ghost);
        state.ghost = ghost;
        state.ghostSize = ghostSize;

        this._updateDragPosition(state, x, y);
        this._onMenuStateChanged?.();
    }

    _updateDragPosition(state, x, y) {
        if (state.ghost) {
            const half = Math.round((state.ghostSize ?? state.item.iconSize) / 2);
            // Gently tether ghost vertically near the dock while following cursor smoothly
            const clampedY = state.dockCenterY + Math.max(-24, Math.min(18, y - state.dockCenterY)) - 4;
            state.ghost.set_position(Math.round(x - half), Math.round(clampedY - half));
        }

        // Determine target favorite slot using exact midpoints between snapshotted slot centers
        const centers = state.origCenters;
        let targetIdx = centers.length - 1;
        for (let i = 0; i < centers.length - 1; i++) {
            const midpoint = (centers[i] + centers[i + 1]) / 2;
            if (x < midpoint) {
                targetIdx = i;
                break;
            }
        }
        targetIdx = Math.max(0, Math.min(this._favoriteItems.length - 1, targetIdx));

        if (targetIdx === state.targetIndex)
            return;

        state.targetIndex = targetIdx;
        const origIdx = state.item.favIndex;
        const step = state.slotStep;

        // Live-slide every favorite into its exact preview position so the user sees the final layout
        for (let i = 0; i < this._favoriteItems.length; i++) {
            const fav = this._favoriteItems[i];
            let shiftSlots = 0;

            if (i === origIdx) {
                shiftSlots = targetIdx - origIdx;
            } else if (origIdx < targetIdx && i > origIdx && i <= targetIdx) {
                shiftSlots = -1;
            } else if (origIdx > targetIdx && i >= targetIdx && i < origIdx) {
                shiftSlots = 1;
            }

            fav.button.ease({
                translation_x: Math.round(shiftSlots * step),
                duration: 150,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    _cancelDrag() {
        if (this._dragCaptureId) {
            global.stage.disconnect(this._dragCaptureId);
            this._dragCaptureId = 0;
        }

        if (this._dragState) {
            const {item, ghost, active} = this._dragState;

            for (const fav of this._favoriteItems) {
                fav.button.remove_all_transitions();
                fav.button.translation_x = 0;
            }

            if (item) {
                item.button?.remove_style_class_name('dragging-slot');
                item.button?.remove_style_pseudo_class('active');
                item.button?.sync_hover();
                if (item.iconBin)
                    item.iconBin.opacity = 255;
                if (item.indicatorsBox)
                    item.indicatorsBox.opacity = 255;
            }

            if (ghost) {
                if (ghost.get_parent())
                    ghost.get_parent().remove_child(ghost);
                ghost.destroy();
            }

            this._dragState = null;
            if (active) {
                this._onMenuStateChanged?.();
                if (this._pendingRebuild) {
                    this._pendingRebuild = false;
                    this._scheduleRebuild();
                }
            }
        }
    }

    // --- macOS-style Bell-Curve Magnification & Tactile Click Pulse ---

    _pulseIconClick(iconBin) {
        if (!iconBin)
            return;
        iconBin.ease({
            scale_x: 0.88,
            scale_y: 0.88,
            duration: 75,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                if (!this.actor || !iconBin || !iconBin.get_stage())
                    return;
                const hovered = this._hoveredIndex >= 0 &&
                    this._orderedItems[this._hoveredIndex]?.iconBin === iconBin &&
                    this._settings.get_boolean('dock-magnification');
                const restore = hovered ? 1.18 : 1.0;
                iconBin.ease({
                    scale_x: restore,
                    scale_y: restore,
                    duration: 140,
                    mode: Clutter.AnimationMode.EASE_OUT_BACK,
                });
            },
        });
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
                    targetScale = 1.18;
                    targetLift = -2;
                } else if (dist === 1) {
                    targetScale = 1.09;
                    targetLift = -1;
                } else if (dist === 2) {
                    targetScale = 1.03;
                    targetLift = 0;
                }
            }

            iconBin.ease({
                scale_x: targetScale,
                scale_y: targetScale,
                translation_y: targetLift,
                duration: 135,
                mode: targetScale > 1.12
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
                this._scheduleTooltip(button, 'Mostrar aplicaciones');
                if (this._settings.get_boolean('dock-magnification')) {
                    this._showAppsIcon.ease({
                        scale_x: 1.14,
                        scale_y: 1.14,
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

        const stableWindows = [...windows].sort((a, b) => a.get_id() - b.get_id());
        const stableFocusedIdx = stableWindows.indexOf(focusWin);

        if (stableFocusedIdx === -1) {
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
        if (this._destroyed || !this.actor)
            return;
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

    // --- Delayed Tooltips ---

    _cancelTooltipTimer() {
        if (this._tooltipTimerId) {
            GLib.source_remove(this._tooltipTimerId);
            this._tooltipTimerId = 0;
        }
    }

    _scheduleTooltip(sourceActor, text) {
        this._cancelTooltipTimer();

        const configuredDelay = this._settings.get_int('tooltip-delay-ms');
        const delay = this._tooltip?.visible
            ? Math.min(configuredDelay, TOOLTIP_SWITCH_MS)
            : configuredDelay;

        if (delay <= 0) {
            this._showTooltip(sourceActor, text);
            return;
        }

        this._tooltipTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._tooltipTimerId = 0;
            if (this.actor?.visible && sourceActor.mapped && sourceActor.hover && !this._dragState?.active)
                this._showTooltip(sourceActor, text);
            return GLib.SOURCE_REMOVE;
        });
    }

    _showTooltip(sourceActor, text) {
        if (!this._tooltip || !text || !sourceActor?.mapped)
            return;

        this._tooltip.set_text(text);
        raisePopupAboveIslands(this._tooltip);
        this._tooltip.show();

        const [stageX, stageY] = sourceActor.get_transformed_position();
        const [itemW] = sourceActor.get_transformed_size();
        const [, labelW] = this._tooltip.get_preferred_width(-1);
        const [, labelH] = this._tooltip.get_preferred_height(-1);

        const monitor = this._getMonitor();
        const minX = monitor ? monitor.x + 6 : 6;
        const maxX = monitor ? monitor.x + monitor.width - labelW - 6 : global.stage.width - labelW - 6;

        const x = Math.round(Math.max(minX, Math.min(maxX, stageX + (itemW - labelW) / 2)));
        const y = Math.round(stageY - labelH - 14);

        this._tooltip.set_position(x, y);
    }

    _hideTooltip() {
        this._cancelTooltipTimer();
        this._tooltip?.hide();
    }
}
