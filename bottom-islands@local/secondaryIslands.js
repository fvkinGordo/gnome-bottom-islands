import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {CenterAppDock} from './appDock.js';
import {IslandVisibilityController, raiseAboveWindows} from './islandVisibility.js';
import {createNotchEar, updateNotchEar} from './notchShape.js';

const NOTCH_COLORS = {
    black: [0, 0, 0],
    dark: [28, 28, 32],
};
const NOTCH_BORDER_ALPHA = 0.14;

export class SecondaryMonitorSet {
    constructor(settings, monitorIndex, unredirectCoordinator, onOpenPrimaryMenu = null) {
        this._settings = settings;
        this._monitorIndex = monitorIndex;
        this._unredirect = unredirectCoordinator;
        this._onOpenPrimaryMenu = onOpenPrimaryMenu;
        this._lastSize = null;
        this._positionIdleId = 0;

        this._notchRow = null;
        this._leftEar = null;
        this._notchBody = null;
        this._rightEar = null;

        this._leftSection = null;
        this._workspacesBox = null;
        this._leftDivider = null;
        this._centerDock = null;
        this._rightDivider = null;
        this._rightSection = null;
        this._clockBtn = null;
        this._clockLabel = null;
        this._rightSeparator = null;
        this._qsBtn = null;

        this._visibilityController = null;

        this._createNotch();
        this._setupVisibilityController();
        this.applyLayout();
        this.applyStyles();
        this.schedulePosition();
        this._visibilityController?.playEntrance('notch');
    }

    _createNotch() {
        this._notchRow = new St.BoxLayout({
            name: `bottomNotch_${this._monitorIndex}`,
            style_class: 'bottom-notch-row',
            reactive: false,
            track_hover: true,
            y_align: Clutter.ActorAlign.END,
        });

        this._leftEar = createNotchEar('left', 14);
        this._rightEar = createNotchEar('right', 14);

        this._notchBody = new St.BoxLayout({
            name: `bottomNotchBody_${this._monitorIndex}`,
            style_class: 'bottom-notch-body',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.FILL,
            y_expand: true,
        });

        this._notchRow.add_child(this._leftEar);
        this._notchRow.add_child(this._notchBody);
        this._notchRow.add_child(this._rightEar);

        // Left section: synced workspace dots + click toggles Overview + scroll switches workspaces
        this._leftSection = new St.BoxLayout({
            style_class: 'bottom-notch-section bottom-notch-left',
            y_align: Clutter.ActorAlign.FILL,
            y_expand: true,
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
        this._activitiesBtn = activitiesBtn;
        this._leftSection.add_child(this._activitiesBtn);

        this._leftClockSeparator = new St.Widget({
            style_class: 'bottom-island-separator',
            y_expand: true,
        });

        global.workspace_manager.connectObject(
            'notify::n-workspaces', () => this._rebuildWorkspaceDots(),
            'active-workspace-changed', () => this._rebuildWorkspaceDots(),
            this
        );
        this._rebuildWorkspaceDots();

        this._leftDivider = new St.Widget({
            style_class: 'bottom-notch-divider',
            y_expand: true,
        });
        this._rightDivider = new St.Widget({
            style_class: 'bottom-notch-divider',
            y_expand: true,
        });

        // Center section: embedded apps dock scoped to this monitor
        this._centerDock = new CenterAppDock(
            this._settings,
            () => this.schedulePosition(),
            () => this._visibilityController?.scheduleEvaluate(),
            {
                monitorIndex: this._monitorIndex,
                scopeGeometriesToMonitor: true,
            }
        );
        this._centerDock.setFallbackGeometryActor(this._notchBody);

        // Right section: synced clock + Control Center trigger
        this._rightSection = new St.BoxLayout({
            style_class: 'bottom-notch-section bottom-notch-right',
            y_align: Clutter.ActorAlign.FILL,
            y_expand: true,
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

        this._notchRow.connectObject(
            'notify::width', () => this.schedulePosition(),
            'notify::height', () => this.schedulePosition(),
            this
        );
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
            'notch',
            this._notchRow,
            () => Boolean(this._centerDock?.hasOpenMenu()),
            {
                onHide: () => this._centerDock?.onBeforeHide(),
                onShow: () => this.schedulePosition(),
            }
        );
    }

    applyLayout() {
        const showLeft = this._settings.get_boolean('show-left-island');
        const showCenter = this._settings.get_boolean('show-center-island');
        const showRight = this._settings.get_boolean('show-right-island');
        const anyVisible = showLeft || showCenter || showRight;
        const hasLeftContent = showLeft || showRight;

        // Option A layout: [ ● ○ | 22:29 ] | [ Apps | ⊞ ] | [ ⚙ ]
        for (const child of [this._activitiesBtn, this._leftClockSeparator, this._clockBtn]) {
            if (child?.get_parent())
                child.get_parent().remove_child(child);
        }
        if (showLeft)
            this._leftSection.add_child(this._activitiesBtn);
        if (showLeft && showRight)
            this._leftSection.add_child(this._leftClockSeparator);
        if (showRight)
            this._leftSection.add_child(this._clockBtn);

        for (const child of [this._rightSeparator, this._qsBtn]) {
            if (child?.get_parent())
                child.get_parent().remove_child(child);
        }
        if (showRight)
            this._rightSection.add_child(this._qsBtn);

        // Rebuild notch body order with dividers only between visible sections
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

    applyStyles() {
        const height = this._settings.get_int('island-height');
        const radius = this._settings.get_int('border-radius');
        const clampedRadius = Math.min(radius, Math.floor(height / 2));
        const layoutStyle = this._settings.get_string('layout-style');
        const opacity = this._settings.get_int('background-opacity') / 100.0;
        const showBorder = this._settings.get_boolean('show-border');
        const isFlushNotch = layoutStyle === 'notch' && this._settings.get_int('bottom-margin') === 0;
        const colorKey = this._settings.get_string('notch-bg-color');
        const [bgR, bgG, bgB] = NOTCH_COLORS[colorKey] ?? NOTCH_COLORS.black;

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
        const monitors = Main.layoutManager?.monitors;
        const monitor = monitors?.[this._monitorIndex];
        if (!monitor || !this._notchRow)
            return;

        const layoutStyle = this._settings.get_string('layout-style');
        const rawBottomMargin = this._settings.get_int('bottom-margin');
        const bottomMargin = layoutStyle === 'floating' ? Math.max(rawBottomMargin, 10) : rawBottomMargin;
        const sideMargin = Math.min(this._settings.get_int('side-margin'), 120);
        const unifiedHeight = this._settings.get_int('island-height');
        const radius = Math.min(this._settings.get_int('border-radius'), Math.floor(unifiedHeight / 2));
        const isFlushNotch = layoutStyle === 'notch' && rawBottomMargin === 0;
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
            this._centerDock.destroy();
            this._centerDock = null;
        }

        for (const orphan of [
            this._leftSection,
            this._activitiesBtn,
            this._leftClockSeparator,
            this._leftDivider,
            this._rightDivider,
            this._rightSection,
            this._clockBtn,
            this._rightSeparator,
            this._qsBtn,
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
        this._workspacesBox = null;
        this._leftDivider = null;
        this._rightDivider = null;
        this._rightSection = null;
        this._clockBtn = null;
        this._clockLabel = null;
        this._rightSeparator = null;
        this._qsBtn = null;
        this._lastSize = null;
    }
}
