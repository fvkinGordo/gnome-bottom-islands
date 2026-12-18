import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {CenterAppDock} from './appDock.js';
import {
    IslandVisibilityController,
    raiseAboveWindows,
    raisePopupAboveIslands,
} from './islandVisibility.js';

const RIGHT_AUX_ROLES = ['screenRecording', 'screenSharing'];
const RIGHT_MENU_ROLES = ['dateMenu', 'quickSettings', 'screenRecording', 'screenSharing'];

export default class BottomIslandsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._originals = new Map();
        this._lastSizes = new Map();
        this._positionIdleId = 0;

        this._leftIsland = null;
        this._rightIsland = null;
        this._rightSeparator = null;
        this._centerDock = null;
        this._visibilityController = null;

        this._createIslands();
        this._setupVisibilityController();
        this._applyLayout();
        this._applyStyles();
        this._applyTopBarVisibility();
        this._applyOverviewDashVisibility();
        this._schedulePosition();

        Main.layoutManager.connectObject(
            'monitors-changed', () => this._schedulePosition(),
            this
        );

        this._connectRightMenuSignals();

        this._settings.connectObject(
            'changed::hide-top-bar', () => this._applyTopBarVisibility(),
            'changed::hide-overview-dash', () => this._applyOverviewDashVisibility(),
            'changed::show-left-island', () => {
                this._applyLayout();
                this._schedulePosition();
            },
            'changed::show-center-island', () => {
                this._applyLayout();
                this._applyOverviewDashVisibility();
                this._schedulePosition();
            },
            'changed::show-right-island', () => {
                this._applyLayout();
                this._schedulePosition();
            },
            'changed::swap-right-order', () => {
                this._applyLayout();
                this._schedulePosition();
            },
            'changed::show-apps-button', () => this._centerDock?.refresh(),
            'changed::show-running-unpinned', () => this._centerDock?.refresh(),
            'changed::icon-size', () => this._centerDock?.refresh(),
            'changed::dock-magnification', () => {
                if (!this._settings.get_boolean('dock-magnification'))
                    this._centerDock?.resetMagnification();
            },
            'changed::bottom-margin', () => this._schedulePosition(),
            'changed::side-margin', () => this._schedulePosition(),
            'changed::island-gap', () => this._schedulePosition(),
            'changed::island-height', () => {
                this._applyStyles();
                this._centerDock?.refresh();
                this._schedulePosition();
            },
            'changed::border-radius', () => this._applyStyles(),
            'changed::background-opacity', () => this._applyStyles(),
            'changed::show-border', () => this._applyStyles(),
            'changed::intellihide', () => this._visibilityController?.scheduleEvaluate(),
            'changed::hide-in-fullscreen', () => this._visibilityController?.scheduleEvaluate(),
            'changed::reveal-in-fullscreen', () => this._visibilityController?.scheduleEvaluate(),
            this
        );
    }

    disable() {
        if (this._positionIdleId) {
            GLib.source_remove(this._positionIdleId);
            this._positionIdleId = 0;
        }

        Main.layoutManager.disconnectObject(this);
        this._settings?.disconnectObject(this);

        for (const role of RIGHT_MENU_ROLES)
            Main.panel?.statusArea?.[role]?.menu?.disconnectObject(this);

        for (const role of RIGHT_AUX_ROLES)
            Main.panel?.statusArea?.[role]?.disconnectObject(this);

        this._visibilityController?.destroy();
        this._visibilityController = null;

        this._restoreAllIndicators();
        this._destroyIslands();

        if (Main.panel)
            Main.panel.show();

        if (Main.overview?.dash)
            Main.overview.dash.show();

        this._originals = null;
        this._lastSizes = null;
        this._settings = null;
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

        this._rightSeparator = new St.Widget({
            style_class: 'bottom-island-separator',
            y_expand: true,
        });

        this._centerDock = new CenterAppDock(
            this._settings,
            () => this._schedulePosition(),
            () => this._visibilityController?.scheduleEvaluate()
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
        this._visibilityController = new IslandVisibilityController(this._settings);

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
            () => RIGHT_MENU_ROLES.some(role => Boolean(Main.panel?.statusArea?.[role]?.menu?.isOpen)),
            {onShow: () => this._schedulePosition()}
        );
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

    _destroyIslands() {
        if (this._rightSeparator && !this._rightSeparator.get_parent())
            this._rightSeparator.destroy();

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

        // Right island: Clock (dateMenu) + Control Center (quickSettings)
        if (this._rightSeparator.get_parent())
            this._rightSeparator.get_parent().remove_child(this._rightSeparator);

        if (showRight) {
            for (const auxRole of RIGHT_AUX_ROLES)
                this._moveIndicatorToIsland(auxRole, this._rightIsland);

            const firstRole = swapRight ? 'quickSettings' : 'dateMenu';
            const secondRole = swapRight ? 'dateMenu' : 'quickSettings';

            this._moveIndicatorToIsland(firstRole, this._rightIsland);
            this._rightIsland.add_child(this._rightSeparator);
            this._moveIndicatorToIsland(secondRole, this._rightIsland);
        } else {
            for (const auxRole of RIGHT_AUX_ROLES)
                this._restoreIndicator(auxRole);
            this._restoreIndicator('dateMenu');
            this._restoreIndicator('quickSettings');
        }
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
            // Enforce identical outer border-box height across all 3 islands so corner radii match 1:1
            island.set_height(height);
            island.set_style(inlineStyle);
        }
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
        const monitor = Main.layoutManager.primaryMonitor;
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

        // Clamp side-margin dynamically so extreme values can never make the 3 islands overlap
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
                // Compute fresh estimated width even while hidden so reveal never jumps horizontally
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
