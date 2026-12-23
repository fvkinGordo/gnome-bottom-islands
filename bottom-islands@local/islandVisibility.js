import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const OPEN_DURATION = 340;
const HIDE_DURATION = 240;
const TRIGGER_XPAD = 12;
const FULLSCREEN_DWELL_MS = 55;
const FULLSCREEN_DWELL_TOLERANCE = 20;
const HOVER_PAD = 24;
const HIDE_GRACE_MS = 350;
const POINTER_POLL_MS = 120;
const EDGE_TOLERANCE = 10;
const REVEAL_COOLDOWN_US = 500000; // 500ms cooldown prevents hide/show oscillation loops

const COLLIDING_WINDOW_TYPES = new Set([
    Meta.WindowType.NORMAL,
    Meta.WindowType.DIALOG,
    Meta.WindowType.MODAL_DIALOG,
    Meta.WindowType.UTILITY,
]);

export function raiseAboveWindows(actor) {
    if (!actor || actor.get_parent() !== Main.uiGroup)
        return;

    const modalGroup = Main.layoutManager?.modalDialogGroup;
    if (modalGroup && Main.uiGroup.contains(modalGroup))
        Main.uiGroup.set_child_below_sibling(actor, modalGroup);
    else if (Main.uiGroup.contains(global.top_window_group))
        Main.uiGroup.set_child_above_sibling(actor, global.top_window_group);
}

export function raisePopupAboveIslands(actor) {
    if (!actor || actor.get_parent() !== Main.uiGroup)
        return;

    const modalGroup = Main.layoutManager?.modalDialogGroup;
    if (modalGroup && Main.uiGroup.contains(modalGroup))
        Main.uiGroup.set_child_below_sibling(actor, modalGroup);
    else
        Main.uiGroup.set_child_above_sibling(actor, null);
}

export class UnredirectCoordinator {
    constructor() {
        this._requesters = new Set();
        this._disabled = false;
    }

    setNeeded(key, needed) {
        if (needed)
            this._requesters.add(key);
        else
            this._requesters.delete(key);

        const shouldDisable = this._requesters.size > 0;
        if (shouldDisable === this._disabled)
            return;

        if (!global.compositor)
            return;

        if (shouldDisable) {
            if (typeof global.compositor.disable_unredirect === 'function') {
                global.compositor.disable_unredirect();
                this._disabled = true;
            }
        } else {
            if (typeof global.compositor.enable_unredirect === 'function')
                global.compositor.enable_unredirect();
            this._disabled = false;
        }
    }

    destroy() {
        this._requesters.clear();
        if (this._disabled && global.compositor &&
            typeof global.compositor.enable_unredirect === 'function')
            global.compositor.enable_unredirect();
        this._disabled = false;
    }
}

export class IslandVisibilityController {
    constructor(settings, monitorIndex, unredirectCoordinator) {
        this._settings = settings;
        this._monitorIndex = monitorIndex;
        this._unredirect = unredirectCoordinator;
        this._unredirectKey = `monitor_${monitorIndex}`;
        this._islands = new Map();
        this._trackedWindows = new Set();
        this._evalIdleId = 0;
        this._fullscreenFollowupId = 0;
        this._pointerWatchId = 0;
        this._previewPauseId = 0;
        this._previewPaused = false;
        this._stageCaptureId = 0;
        this._destroyed = false;

        this._connectGlobalSignals();
        this._trackExistingWindows();
    }

    setMonitorIndex(monitorIndex) {
        if (this._monitorIndex === monitorIndex)
            return;
        this._unredirect?.setNeeded(this._unredirectKey, false);
        this._monitorIndex = monitorIndex;
        this._unredirectKey = `monitor_${monitorIndex}`;
        this.repositionTriggers();
        this.scheduleEvaluate();
    }

    _getMonitor() {
        const monitors = Main.layoutManager?.monitors;
        if (!monitors || monitors.length === 0)
            return null;
        if (this._monitorIndex >= 0 && this._monitorIndex < monitors.length)
            return monitors[this._monitorIndex];
        return Main.layoutManager.primaryMonitor ?? null;
    }

    _getTriggerHeight() {
        return Math.max(1, Math.min(10, this._settings.get_int('trigger-height')));
    }

    pauseIntellihide(durationMs = 3200) {
        this._previewPaused = true;
        if (this._previewPauseId) {
            GLib.source_remove(this._previewPauseId);
            this._previewPauseId = 0;
        }

        this.scheduleEvaluate();

        this._previewPauseId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, durationMs, () => {
            this._previewPauseId = 0;
            this._previewPaused = false;

            // Keep any island revealed if the user is actively hovering over it when preview ends
            const monitor = this._getMonitor();
            const [px, py] = global.get_pointer();
            for (const entry of this._islands.values()) {
                if (entry.enabled && this._isPointerInIslandZone(entry, monitor, px, py))
                    entry.revealed = true;
            }
            this.scheduleEvaluate();
            return GLib.SOURCE_REMOVE;
        });
    }

    revealIsland(id) {
        const entry = this._islands.get(id);
        if (!entry || !entry.enabled)
            return;

        this._cancelRevealTimer(entry);
        this._cancelHideDelay(entry);
        entry.revealed = true;
        this._setIslandHidden(entry, false);
        entry.trigger.hide();
        this._ensurePointerWatch();
        this._syncFullscreenUnredirect(this._getMonitor());
    }

    repositionTriggers() {
        for (const entry of this._islands.values())
            this._positionTrigger(entry);
    }

    registerIsland(id, actor, hasOpenMenu, callbacks = {}) {
        const trigger = new St.Widget({
            name: `bottomIslandTrigger_${this._monitorIndex}_${id}`,
            reactive: true,
            visible: false,
            style: 'background-color: transparent;',
        });

        Main.layoutManager.addTopChrome(trigger, {
            affectsStruts: false,
            trackFullscreen: false,
        });
        raiseAboveWindows(trigger);

        const entry = {
            id,
            actor,
            trigger,
            hasOpenMenu,
            onHide: callbacks.onHide ?? null,
            onShow: callbacks.onShow ?? null,
            enabled: false,
            hidden: false,
            revealed: false,
            animating: false,
            animSeq: 0,
            lastHideUs: 0,
            rect: {x: 0, y: 0, width: 0, height: 0},
            revealTimerId: 0,
            hideDelayId: 0,
        };

        trigger.connectObject(
            'enter-event', () => {
                this._triggerReveal(entry);
                return Clutter.EVENT_PROPAGATE;
            },
            this
        );

        actor.connectObject(
            'enter-event', () => {
                this._cancelHideDelay(entry);
                return Clutter.EVENT_PROPAGATE;
            },
            'leave-event', () => {
                if (entry.revealed)
                    this._ensurePointerWatch();
                return Clutter.EVENT_PROPAGATE;
            },
            this
        );

        this._islands.set(id, entry);
    }

    setIslandEnabled(id, enabled) {
        const entry = this._islands.get(id);
        if (!entry)
            return;

        entry.enabled = Boolean(enabled);
        if (!entry.enabled) {
            this._cancelRevealTimer(entry);
            this._cancelHideDelay(entry);
            entry.revealed = false;
            entry.hidden = false;
            entry.trigger.hide();
        }
        this.scheduleEvaluate();
    }

    updateIslandRect(id, x, y, width, height) {
        const entry = this._islands.get(id);
        if (!entry)
            return;

        entry.rect = {
            x: Math.round(x),
            y: Math.round(y),
            width: Math.round(width),
            height: Math.round(height),
        };

        this._positionTrigger(entry);
        this.scheduleEvaluate();
    }

    isIslandHidden(id) {
        const entry = this._islands.get(id);
        return Boolean(entry?.hidden);
    }

    scheduleEvaluate() {
        if (this._evalIdleId)
            return;

        this._evalIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._evalIdleId = 0;
            this.evaluateAll();
            return GLib.SOURCE_REMOVE;
        });
    }

    evaluateAll() {
        if (this._destroyed)
            return;
        const monitor = this._getMonitor();
        for (const entry of this._islands.values())
            this._evaluateIsland(entry, monitor);

        this._syncStageEdgeCapture();
        this._syncFullscreenUnredirect(monitor);
    }

    destroy() {
        this._destroyed = true;
        if (this._evalIdleId) {
            GLib.source_remove(this._evalIdleId);
            this._evalIdleId = 0;
        }
        if (this._fullscreenFollowupId) {
            GLib.source_remove(this._fullscreenFollowupId);
            this._fullscreenFollowupId = 0;
        }
        if (this._pointerWatchId) {
            GLib.source_remove(this._pointerWatchId);
            this._pointerWatchId = 0;
        }
        if (this._previewPauseId) {
            GLib.source_remove(this._previewPauseId);
            this._previewPauseId = 0;
        }
        this._previewPaused = false;
        this._disconnectStageEdgeCapture();
        this._unredirect?.setNeeded(this._unredirectKey, false);

        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);

        for (const win of this._trackedWindows)
            win.disconnectObject(this);
        this._trackedWindows.clear();

        for (const entry of this._islands.values()) {
            this._cancelRevealTimer(entry);
            this._cancelHideDelay(entry);

            entry.actor?.disconnectObject(this);
            if (entry.actor) {
                entry.actor.remove_all_transitions();
                entry.actor.translation_y = 0;
                entry.actor.scale_x = 1;
                entry.actor.scale_y = 1;
                entry.actor.opacity = 255;
                entry.actor.reactive = true;
            }

            entry.trigger?.disconnectObject(this);
            if (entry.trigger) {
                if (entry.trigger.get_parent())
                    Main.layoutManager.removeChrome(entry.trigger);
                entry.trigger.destroy();
            }
        }
        this._islands.clear();
    }

    _connectGlobalSignals() {
        global.display.connectObject(
            'window-created', (_display, win) => {
                this._trackWindow(win);
                this.scheduleEvaluate();
            },
            'notify::focus-window', () => this.scheduleEvaluate(),
            'in-fullscreen-changed', () => {
                this.scheduleEvaluate();
                if (this._fullscreenFollowupId)
                    GLib.source_remove(this._fullscreenFollowupId);
                this._fullscreenFollowupId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 140, () => {
                    this._fullscreenFollowupId = 0;
                    this.evaluateAll();
                    return GLib.SOURCE_REMOVE;
                });
            },
            'restacked', () => {
                // Keep any visible notch strictly above all windows without covering open menus
                for (const entry of this._islands.values()) {
                    if (entry.enabled && !entry.hidden && entry.actor && !entry.hasOpenMenu?.())
                        raiseAboveWindows(entry.actor);
                }
                this.scheduleEvaluate();
            },
            'grab-op-end', () => this.scheduleEvaluate(),
            this
        );

        global.workspace_manager.connectObject(
            'active-workspace-changed', () => this.scheduleEvaluate(),
            this
        );

        Main.overview.connectObject(
            'showing', () => this.scheduleEvaluate(),
            'shown', () => this.scheduleEvaluate(),
            'hiding', () => this.scheduleEvaluate(),
            'hidden', () => this.scheduleEvaluate(),
            this
        );

        Main.layoutManager.connectObject(
            'monitors-changed', () => {
                this.repositionTriggers();
                this.scheduleEvaluate();
            },
            this
        );
    }

    _trackExistingWindows() {
        for (const actor of global.get_window_actors()) {
            if (actor.meta_window)
                this._trackWindow(actor.meta_window);
        }
    }

    _trackWindow(win) {
        if (!win || this._trackedWindows.has(win))
            return;

        this._trackedWindows.add(win);
        win.connectObject(
            'position-changed', () => this.scheduleEvaluate(),
            'size-changed', () => this.scheduleEvaluate(),
            'notify::minimized', () => this.scheduleEvaluate(),
            'notify::fullscreen', () => this.scheduleEvaluate(),
            'workspace-changed', () => this.scheduleEvaluate(),
            'unmanaged', () => {
                win.disconnectObject(this);
                this._trackedWindows.delete(win);
                this.scheduleEvaluate();
            },
            this
        );
    }

    _positionTrigger(entry) {
        const monitor = this._getMonitor();
        if (!monitor || !entry.trigger)
            return;

        const triggerH = this._getTriggerHeight();
        const minX = monitor.x;
        const maxX = monitor.x + monitor.width;
        const x1 = Math.max(minX, entry.rect.x - TRIGGER_XPAD);
        const x2 = Math.min(maxX, entry.rect.x + entry.rect.width + TRIGGER_XPAD);
        const width = Math.max(32, x2 - x1);

        entry.trigger.set_position(
            Math.round(x1),
            Math.round(monitor.y + monitor.height - triggerH)
        );
        entry.trigger.set_size(Math.round(width), triggerH);
    }

    _isIslandColliding(entry, monitor) {
        if (!monitor || entry.rect.width <= 0 || entry.rect.height <= 0)
            return false;

        const ws = global.workspace_manager.get_active_workspace();
        if (!ws)
            return false;

        const ix1 = entry.rect.x;
        const iy1 = entry.rect.y;
        const ix2 = ix1 + entry.rect.width;
        const iy2 = monitor.y + monitor.height;

        for (const win of ws.list_windows()) {
            if (win.minimized || win.is_skip_taskbar() || !win.showing_on_its_workspace())
                continue;
            if (!COLLIDING_WINDOW_TYPES.has(win.window_type))
                continue;
            if (win.get_monitor() !== this._monitorIndex)
                continue;

            const wr = win.get_frame_rect();
            if (wr.width <= 0 || wr.height <= 0)
                continue;

            const intersects =
                wr.x < ix2 &&
                wr.x + wr.width > ix1 &&
                wr.y < iy2 &&
                wr.y + wr.height > iy1;

            if (intersects)
                return true;
        }

        return false;
    }

    _evaluateIsland(entry, monitor) {
        if (!entry.enabled || !entry.actor)
            return;

        const inOverview = Main.overview.visible;
        const inFullscreen = Boolean(monitor?.inFullscreen) && !inOverview;
        const hideInFullscreen = this._settings.get_boolean('hide-in-fullscreen');
        const revealInFullscreen = this._settings.get_boolean('reveal-in-fullscreen');
        const intellihide = this._settings.get_boolean('intellihide') && !this._previewPaused;
        const menuOpen = Boolean(entry.hasOpenMenu?.());

        const hiddenByFullscreen = inFullscreen && hideInFullscreen && !this._previewPaused;
        const hiddenByCollision = !inOverview && !hiddenByFullscreen &&
            intellihide && this._isIslandColliding(entry, monitor);
        const shouldHideBase = hiddenByFullscreen || hiddenByCollision;
        const canReveal = !hiddenByFullscreen || revealInFullscreen;

        if (!shouldHideBase || menuOpen) {
            this._cancelRevealTimer(entry);
            this._cancelHideDelay(entry);
            if (!shouldHideBase)
                entry.revealed = false;
            this._setIslandHidden(entry, false);
            entry.trigger.hide();
            return;
        }

        if (entry.revealed && canReveal) {
            this._setIslandHidden(entry, false);
            entry.trigger.hide();
            this._ensurePointerWatch();
        } else {
            this._cancelHideDelay(entry);
            entry.revealed = false;
            this._setIslandHidden(entry, true);
            if (canReveal) {
                this._positionTrigger(entry);
                raiseAboveWindows(entry.trigger);
                entry.trigger.show();
            } else {
                entry.trigger.hide();
            }
        }
    }

    _setIslandHidden(entry, hide) {
        const actor = entry.actor;
        if (!actor)
            return;

        const bottomMargin = this._settings.get_int('bottom-margin');
        const islandHeight = entry.rect.height > 0
            ? entry.rect.height
            : this._settings.get_int('island-height');
        const slideDist = Math.round(islandHeight + bottomMargin + 6);

        // Anchor transforms to the bottom center so the notch rises smoothly out of the screen edge
        actor.set_pivot_point(0.5, 1.0);

        if (entry.hidden === hide) {
            // Query Clutter's actual running transition so animating state can never get stuck
            const isTransitioning = actor.get_transition('translation-y') !== null ||
                actor.get_transition('opacity') !== null;
            if (isTransitioning)
                return;

            entry.animating = false;
            if (!hide && (!actor.visible || actor.opacity < 255 || Math.abs(actor.translation_y) > 0.5 ||
                Math.abs(actor.scale_x - 1) > 0.01 || Math.abs(actor.scale_y - 1) > 0.01)) {
                raiseAboveWindows(actor);
                actor.show();
                actor.reactive = true;
                actor.translation_y = 0;
                actor.scale_x = 1;
                actor.scale_y = 1;
                actor.opacity = 255;
            }
            return;
        }

        const seq = ++entry.animSeq;
        entry.hidden = hide;
        entry.animating = true;
        actor.remove_all_transitions();

        if (hide) {
            entry.lastHideUs = GLib.get_monotonic_time();
            entry.onHide?.();
            actor.reactive = false;
            actor.ease({
                translation_y: slideDist,
                scale_x: 0.96,
                scale_y: 0.92,
                opacity: 0,
                duration: HIDE_DURATION,
                mode: Clutter.AnimationMode.EASE_IN_CUBIC,
                onStopped: () => {
                    if (entry.animSeq !== seq || !entry.actor)
                        return;
                    entry.animating = false;
                    if (entry.hidden) {
                        entry.actor.opacity = 0;
                        entry.actor.hide();
                    }
                    // Release unredirect only after the hide animation actually completes
                    this._syncFullscreenUnredirect(this._getMonitor());
                },
            });
        } else {
            raiseAboveWindows(actor);
            actor.show();
            actor.reactive = true;
            entry.onShow?.();
            if (actor.opacity === 0 && Math.abs(actor.translation_y) < 1) {
                actor.translation_y = slideDist;
                actor.scale_x = 0.96;
                actor.scale_y = 0.92;
            }

            actor.ease({
                translation_y: 0,
                scale_x: 1,
                scale_y: 1,
                opacity: 255,
                duration: OPEN_DURATION,
                mode: Clutter.AnimationMode.EASE_OUT_QUINT,
                onStopped: () => {
                    if (entry.animSeq !== seq || !entry.actor)
                        return;
                    entry.animating = false;
                    if (!entry.hidden) {
                        entry.actor.translation_y = 0;
                        entry.actor.scale_x = 1;
                        entry.actor.scale_y = 1;
                        entry.actor.opacity = 255;
                        entry.actor.show();
                        entry.actor.reactive = true;
                        entry.onShow?.();
                    }
                },
            });
        }
    }

    playEntrance(id) {
        const entry = this._islands.get(id);
        const actor = entry?.actor;
        if (!entry || !actor || !entry.enabled || entry.hidden)
            return;

        const bottomMargin = this._settings.get_int('bottom-margin');
        const islandHeight = entry.rect.height > 0
            ? entry.rect.height
            : this._settings.get_int('island-height');
        const slideDist = Math.round(islandHeight + bottomMargin + 6);

        const seq = ++entry.animSeq;
        actor.remove_all_transitions();
        actor.set_pivot_point(0.5, 1.0);
        actor.translation_y = slideDist;
        actor.scale_x = 0.96;
        actor.scale_y = 0.92;
        actor.opacity = 0;
        actor.show();
        entry.animating = true;

        actor.ease({
            translation_y: 0,
            scale_x: 1,
            scale_y: 1,
            opacity: 255,
            duration: OPEN_DURATION + 60,
            mode: Clutter.AnimationMode.EASE_OUT_QUINT,
            onStopped: () => {
                if (entry.animSeq !== seq || !entry.actor)
                    return;
                entry.animating = false;
                if (!entry.hidden) {
                    entry.actor.translation_y = 0;
                    entry.actor.scale_x = 1;
                    entry.actor.scale_y = 1;
                    entry.actor.opacity = 255;
                }
            },
        });
    }

    _triggerReveal(entry) {
        if (!entry.enabled || !entry.hidden || entry.revealed)
            return;

        // Prevent rapid hide->show flicker loops if cursor stays right on the boundary
        if (GLib.get_monotonic_time() - entry.lastHideUs < REVEAL_COOLDOWN_US)
            return;

        const monitor = this._getMonitor();
        if (!monitor)
            return;

        const inFullscreen = Boolean(monitor.inFullscreen) && !Main.overview.visible;
        if (inFullscreen && !this._settings.get_boolean('reveal-in-fullscreen'))
            return;

        const revealNow = () => {
            entry.revealTimerId = 0;
            entry.revealed = true;
            const curMon = this._getMonitor();
            // Lock compositor composition (disable direct scanout) while notch is revealed over any window
            this._unredirect?.setNeeded(this._unredirectKey, !Main.overview.visible);
            this._evaluateIsland(entry, curMon);
            this._syncStageEdgeCapture();
            this._ensurePointerWatch();
        };

        if (inFullscreen) {
            if (entry.revealTimerId)
                return;

            entry.revealTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FULLSCREEN_DWELL_MS, () => {
                entry.revealTimerId = 0;
                if (this._destroyed)
                    return GLib.SOURCE_REMOVE;
                const mon = this._getMonitor();
                if (!mon)
                    return GLib.SOURCE_REMOVE;

                const [px, py] = global.get_pointer();
                const inColumn = px >= entry.rect.x - TRIGGER_XPAD &&
                    px <= entry.rect.x + entry.rect.width + TRIGGER_XPAD;
                const nearBottom = py >= mon.y + mon.height - FULLSCREEN_DWELL_TOLERANCE &&
                    py <= mon.y + mon.height + EDGE_TOLERANCE;

                if (inColumn && nearBottom)
                    revealNow();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this._cancelRevealTimer(entry);
            revealNow();
        }
    }

    _syncStageEdgeCapture() {
        let anyHiddenRevealable = false;
        const monitor = this._getMonitor();
        const inFullscreen = Boolean(monitor?.inFullscreen) && !Main.overview.visible;
        const canReveal = !inFullscreen || this._settings.get_boolean('reveal-in-fullscreen');

        if (canReveal) {
            for (const entry of this._islands.values()) {
                if (entry.enabled && entry.hidden) {
                    anyHiddenRevealable = true;
                    break;
                }
            }
        }

        if (anyHiddenRevealable) {
            if (!this._stageCaptureId) {
                this._stageCaptureId = global.stage.connect('captured-event', (_stage, event) => {
                    if (event.type() !== Clutter.EventType.MOTION)
                        return Clutter.EVENT_PROPAGATE;

                    const mon = this._getMonitor();
                    if (!mon)
                        return Clutter.EVENT_PROPAGATE;

                    const [px, py] = event.get_coords();
                    const threshold = this._getTriggerHeight();
                    if (px < mon.x || px > mon.x + mon.width)
                        return Clutter.EVENT_PROPAGATE;
                    if (py < mon.y + mon.height - threshold || py > mon.y + mon.height + EDGE_TOLERANCE)
                        return Clutter.EVENT_PROPAGATE;

                    for (const entry of this._islands.values()) {
                        if (!entry.enabled || !entry.hidden)
                            continue;
                        if (px >= entry.rect.x - TRIGGER_XPAD &&
                            px <= entry.rect.x + entry.rect.width + TRIGGER_XPAD) {
                            this._triggerReveal(entry);
                            break;
                        }
                    }
                    return Clutter.EVENT_PROPAGATE;
                });
            }
        } else {
            this._disconnectStageEdgeCapture();
        }
    }

    _disconnectStageEdgeCapture() {
        if (this._stageCaptureId) {
            global.stage.disconnect(this._stageCaptureId);
            this._stageCaptureId = 0;
        }
    }

    _syncFullscreenUnredirect(monitor) {
        if (Main.overview.visible) {
            this._unredirect?.setNeeded(this._unredirectKey, false);
            return;
        }

        // Keep direct scanout disabled whenever the notch is actively revealed or animating
        // over a colliding/maximized/fullscreen window, even if the mouse stops moving.
        let needDisableUnredirect = false;
        const inFullscreen = Boolean(monitor?.inFullscreen);

        for (const entry of this._islands.values()) {
            if (!entry.enabled)
                continue;
            const isShown = !entry.hidden || entry.revealed || entry.animating || entry.hasOpenMenu?.();
            if (!isShown)
                continue;

            if (inFullscreen || entry.revealed || entry.animating || entry.hasOpenMenu?.() ||
                (monitor && this._isIslandColliding(entry, monitor))) {
                needDisableUnredirect = true;
                break;
            }
        }

        this._unredirect?.setNeeded(this._unredirectKey, needDisableUnredirect);
    }

    _cancelRevealTimer(entry) {
        if (entry.revealTimerId) {
            GLib.source_remove(entry.revealTimerId);
            entry.revealTimerId = 0;
        }
    }

    _cancelHideDelay(entry) {
        if (entry.hideDelayId) {
            GLib.source_remove(entry.hideDelayId);
            entry.hideDelayId = 0;
        }
    }

    _isPointerInIslandZone(entry, monitor, px, py) {
        if (entry.actor?.hover)
            return true;

        if (!monitor)
            return false;

        const x1 = entry.rect.x - HOVER_PAD;
        const x2 = entry.rect.x + entry.rect.width + HOVER_PAD;
        const y1 = entry.rect.y - HOVER_PAD;
        const y2 = monitor.y + monitor.height + EDGE_TOLERANCE;

        return px >= x1 && px <= x2 && py >= y1 && py <= y2;
    }

    _ensurePointerWatch() {
        if (this._pointerWatchId)
            return;

        this._pointerWatchId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POINTER_POLL_MS, () => {
            if (this._destroyed) {
                this._pointerWatchId = 0;
                return GLib.SOURCE_REMOVE;
            }
            const monitor = this._getMonitor();
            const [px, py] = global.get_pointer();
            let anyRevealed = false;

            for (const entry of this._islands.values()) {
                if (!entry.revealed)
                    continue;

                anyRevealed = true;
                const menuOpen = Boolean(entry.hasOpenMenu?.());
                const inZone = this._isPointerInIslandZone(entry, monitor, px, py);

                if (inZone || menuOpen) {
                    this._cancelHideDelay(entry);
                } else if (!entry.hideDelayId) {
                    entry.hideDelayId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_GRACE_MS, () => {
                        entry.hideDelayId = 0;
                        if (this._destroyed)
                            return GLib.SOURCE_REMOVE;
                        const mon = this._getMonitor();
                        const [cpx, cpy] = global.get_pointer();
                        // Re-verify cursor is truly outside before hiding
                        if (this._isPointerInIslandZone(entry, mon, cpx, cpy) || entry.hasOpenMenu?.())
                            return GLib.SOURCE_REMOVE;

                        entry.revealed = false;
                        this._evaluateIsland(entry, mon);
                        this._syncStageEdgeCapture();
                        return GLib.SOURCE_REMOVE;
                    });
                }
            }

            if (!anyRevealed) {
                this._pointerWatchId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }
}
