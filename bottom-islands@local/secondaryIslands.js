import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {CenterAppDock} from './appDock.js';
import {IslandVisibilityController, raiseAboveWindows} from './islandVisibility.js';

export class SecondaryMonitorSet {
    constructor(settings, monitorIndex, unredirectCoordinator, onOpenPrimaryMenu = null) {
        this._settings = settings;
        this._monitorIndex = monitorIndex;
        this._unredirect = unredirectCoordinator;
        this._onOpenPrimaryMenu = onOpenPrimaryMenu;
        this._lastSizes = new Map();
        this._positionIdleId = 0;

        this._leftIsland = null;
        this._workspacesBox = null;
        this._rightIsland = null;
        this._clockBtn = null;
        this._clockLabel = null;
        this._qsBtn = null;
        this._rightSeparator = null;
        this._centerDock = null;
        this._visibilityController = null;

        this._createIslands();
        this._setupVisibilityController();
        this.applyLayout();
        this.applyStyles();
        this.schedulePosition();
    }

    _createIslands() {
        // Left island: synced workspace dots + click toggles Overview + scroll switches workspaces
        this._leftIsland = new St.BoxLayout({
            name: `bottomIslandLeft_${this._monitorIndex}`,
            style_class: 'bottom-island bottom-island-left',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const activitiesBtn = new St.Button({
            style_class: 'panel-button',
            reactive: true,
            can_focus: true,
            track_hover: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.FILL,
        });
        this._workspacesBox = new St.BoxLayout({
            style_class: 'bottom-secondary-workspaces-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        activitiesBtn.set_child(this._workspacesBox);
        activitiesBtn.connect('clicked', () => Main.overview.toggle());
        activitiesBtn.connect('scroll-event', (_actor, event) =>
            Main.wm.handleWorkspaceScroll(event));
        this._leftIsland.add_child(activitiesBtn);

        global.workspace_manager.connectObject(
            'notify::n-workspaces', () => this._rebuildWorkspaceDots(),
            'active-workspace-changed', () => this._rebuildWorkspaceDots(),
            this
        );
        this._rebuildWorkspaceDots();

        // Right island: live synced clock + Control Center trigger
        this._rightIsland = new St.BoxLayout({
            name: `bottomIslandRight_${this._monitorIndex}`,
            style_class: 'bottom-island bottom-island-right',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._clockBtn = new St.Button({
            style_class: 'panel-button',
            reactive: true,
            can_focus: true,
            track_hover: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.FILL,
        });
        this._clockLabel = new St.Label({
            style_class: 'bottom-secondary-clock-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._clockLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._clockBtn.set_child(this._clockLabel);
        this._clockBtn.connect('clicked', () => {
            if (this._onOpenPrimaryMenu)
                this._onOpenPrimaryMenu('dateMenu');
            else
                Main.panel?.toggleCalendar?.();
        });

        this._syncClockText();
        Main.panel?.statusArea?.dateMenu?._clockDisplay?.connectObject(
            'notify::text', () => {
                this._syncClockText();
                this.schedulePosition();
            },
            this
        );

        this._rightSeparator = new St.Widget({
            style_class: 'bottom-island-separator',
            y_expand: true,
        });

        this._qsBtn = new St.Button({
            style_class: 'panel-button',
            reactive: true,
            can_focus: true,
            track_hover: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.FILL,
        });
        this._qsBtn.set_child(new St.Icon({
            icon_name: 'emblem-system-symbolic',
            style_class: 'bottom-secondary-qs-icon',
        }));
        this._qsBtn.connect('clicked', () => {
            if (this._onOpenPrimaryMenu)
                this._onOpenPrimaryMenu('quickSettings');
            else
                Main.panel?.toggleQuickSettings?.();
        });

        // Center island: full integrated apps dock scoped to this monitor
        this._centerDock = new CenterAppDock(
            this._settings,
            () => this.schedulePosition(),
            () => this._visibilityController?.scheduleEvaluate(),
            {
                monitorIndex: this._monitorIndex,
                scopeGeometriesToMonitor: true,
            }
        );
        this._centerDock.setFallbackGeometryActor(this._leftIsland);

        for (const island of [this._leftIsland, this._centerDock.actor, this._rightIsland]) {
            island.connectObject(
                'notify::width', () => this.schedulePosition(),
                'notify::height', () => this.schedulePosition(),
                this
            );
        }
    }

    _rebuildWorkspaceDots() {
        if (!this._workspacesBox)
            return;

        this._workspacesBox.destroy_all_children();
        const wm = global.workspace_manager;
        const n = wm.n_workspaces;
        const active = wm.get_active_workspace_index();

        for (let i = 0; i < n; i++) {
            const dot = new St.Widget({
                style_class: i === active
                    ? 'bottom-secondary-workspace-dot active'
                    : 'bottom-secondary-workspace-dot',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._workspacesBox.add_child(dot);
        }
        this.schedulePosition();
    }

    _syncClockText() {
        const srcLabel = Main.panel?.statusArea?.dateMenu?._clockDisplay;
        if (srcLabel && this._clockLabel)
            this._clockLabel.set_text(srcLabel.text ?? '');
    }

    _setupVisibilityController() {
        this._visibilityController = new IslandVisibilityController(
            this._settings,
            this._monitorIndex,
            this._unredirect
        );

        this._visibilityController.registerIsland(
            'left',
            this._leftIsland,
            () => false,
            {onShow: () => this.schedulePosition()}
        );

        this._visibilityController.registerIsland(
            'center',
            this._centerDock.actor,
            () => Boolean(this._centerDock?.hasOpenMenu()),
            {
                onHide: () => this._centerDock?.onBeforeHide(),
                onShow: () => this.schedulePosition(),
            }
        );

        this._visibilityController.registerIsland(
            'right',
            this._rightIsland,
            () => false,
            {onShow: () => this.schedulePosition()}
        );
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

    applyLayout() {
        const showLeft = this._settings.get_boolean('show-left-island');
        const showCenter = this._settings.get_boolean('show-center-island');
        const showRight = this._settings.get_boolean('show-right-island');
        const swapRight = this._settings.get_boolean('swap-right-order');

        this._syncIslandChrome('left', this._leftIsland, showLeft);
        this._syncIslandChrome('center', this._centerDock?.actor, showCenter);

        for (const child of [this._clockBtn, this._rightSeparator, this._qsBtn]) {
            if (child?.get_parent())
                child.get_parent().remove_child(child);
        }

        if (showRight) {
            if (swapRight) {
                this._rightIsland.add_child(this._qsBtn);
                this._rightIsland.add_child(this._rightSeparator);
                this._rightIsland.add_child(this._clockBtn);
            } else {
                this._rightIsland.add_child(this._clockBtn);
                this._rightIsland.add_child(this._rightSeparator);
                this._rightIsland.add_child(this._qsBtn);
            }
        }
        this._syncIslandChrome('right', this._rightIsland, showRight);
    }

    applyStyles() {
        const height = this._settings.get_int('island-height');
        const radius = this._settings.get_int('border-radius');
        const clampedRadius = Math.min(radius, Math.floor(height / 2));
        const opacity = this._settings.get_int('background-opacity') / 100.0;
        const showBorder = this._settings.get_boolean('show-border');

        const borderRule = showBorder
            ? 'border: 1px solid rgba(255, 255, 255, 0.18);'
            : 'border: 1px solid transparent;';

        const inlineStyle = [
            `border-radius: ${clampedRadius}px;`,
            `background-color: rgba(28, 28, 32, ${opacity.toFixed(2)});`,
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

    refreshCenterDock() {
        this._centerDock?.refresh();
    }

    resetMagnification() {
        this._centerDock?.resetMagnification();
    }

    repositionTriggers() {
        this._visibilityController?.repositionTriggers();
    }

    pauseIntellihide(ms) {
        this._visibilityController?.pauseIntellihide(ms);
    }

    scheduleEvaluate() {
        this._visibilityController?.scheduleEvaluate();
    }

    schedulePosition() {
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
        const monitor = monitors?.[this._monitorIndex];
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

    destroy() {
        if (this._positionIdleId) {
            GLib.source_remove(this._positionIdleId);
            this._positionIdleId = 0;
        }

        global.workspace_manager.disconnectObject(this);
        Main.panel?.statusArea?.dateMenu?._clockDisplay?.disconnectObject(this);

        this._visibilityController?.destroy();
        this._visibilityController = null;

        if (this._centerDock) {
            this._centerDock.actor?.disconnectObject(this);
            this._centerDock.destroy();
            this._centerDock = null;
        }

        for (const orphan of [this._clockBtn, this._rightSeparator, this._qsBtn]) {
            if (orphan && !orphan.get_parent())
                orphan.destroy();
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
        this._workspacesBox = null;
        this._rightIsland = null;
        this._clockBtn = null;
        this._clockLabel = null;
        this._qsBtn = null;
        this._rightSeparator = null;
        this._lastSizes = null;
    }
}
