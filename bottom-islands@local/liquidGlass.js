import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const LIQUID_GLASS_DECLARATIONS = `
uniform sampler2D tex;
uniform float u_width;
uniform float u_height;
uniform float u_radius;
uniform float u_refraction;
uniform float u_specular;
uniform float u_tint_mode;
uniform float u_mouse_x;
uniform float u_mouse_y;
uniform float u_mouse_active;

float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
`;

const LIQUID_GLASS_SOURCE = `
vec2 uv = cogl_tex_coord_in[0].xy;
vec2 size = vec2(max(u_width, 2.0), max(u_height, 2.0));
vec2 px = uv * size;
vec2 halfSize = size * 0.5;
vec2 p = px - halfSize;

float maxR = max(min(halfSize.x, halfSize.y) - 0.5, 0.0);
float rad = clamp(u_radius, 0.0, maxR);
float d = sdRoundedBox(p, halfSize - vec2(0.5), rad);

float mask = 1.0 - smoothstep(-0.75, 0.75, d);
if (mask <= 0.001) {
    cogl_color_out = vec4(0.0);
} else {
    float eps = 1.0;
    float dx = sdRoundedBox(p + vec2(eps, 0.0), halfSize - vec2(0.5), rad) - d;
    float dy = sdRoundedBox(p + vec2(0.0, eps), halfSize - vec2(0.5), rad) - d;
    vec2 normal = normalize(vec2(dx, dy) + vec2(0.0001));

    // Curved lens rim optical refraction + subtle RGB prismatic dispersion
    float rimWidth = clamp(min(size.x, size.y) * 0.36, 8.0, 22.0);
    float edgeT = clamp(1.0 + d / rimWidth, 0.0, 1.0);
    float smoothEdge = edgeT * edgeT * (3.0 - 2.0 * edgeT);
    float steepLip = edgeT * edgeT * edgeT;
    float refractPx = (smoothEdge * 0.55 + steepLip * 0.45) * 14.0 * u_refraction;

    vec2 baseOffset = -normal * (refractPx / size);
    float chroma = 0.26 * u_refraction;
    vec2 uvR = clamp(uv + baseOffset * (1.0 + chroma), vec2(0.004), vec2(0.996));
    vec2 uvG = clamp(uv + baseOffset, vec2(0.004), vec2(0.996));
    vec2 uvB = clamp(uv + baseOffset * (1.0 - chroma), vec2(0.004), vec2(0.996));

    vec3 glassCol = vec3(
        texture2D(tex, uvR).r,
        texture2D(tex, uvG).g,
        texture2D(tex, uvB).b
    );

    // Apple vibrancy boost so underlying wallpaper glows cleanly through crystal
    float luma = dot(glassCol, vec3(0.299, 0.587, 0.114));
    glassCol = mix(vec3(luma), glassCol, 1.32);

    // Optical glass tint preset: 0 = Clear Tahoe, 1 = Smoked Dark, 2 = Frosted Light
    if (u_tint_mode < 0.5) {
        glassCol = mix(glassCol, vec3(0.08, 0.10, 0.14), 0.16);
        glassCol = mix(glassCol, vec3(0.95, 0.97, 1.0), 0.11);
    } else if (u_tint_mode < 1.5) {
        glassCol = mix(glassCol * 0.65, vec3(0.06, 0.07, 0.10), 0.38);
    } else {
        glassCol = mix(glassCol * 1.06, vec3(0.90, 0.93, 0.98), 0.30);
    }

    // Soft internal top-to-bottom thickness shading
    float vGrad = 1.0 - clamp(uv.y, 0.0, 1.0);
    glassCol += vec3(0.06, 0.07, 0.09) * (vGrad * vGrad) * u_specular;
    glassCol -= vec3(0.04, 0.04, 0.05) * (1.0 - vGrad) * 0.6;

    // Multi-layer Fresnel specular bevel + overhead skylight catchlight
    float rimLine = smoothstep(-2.4, -0.35, d) * smoothstep(0.6, -0.25, d);
    float innerCaustic = smoothstep(-7.0, -1.6, d) * smoothstep(-0.2, -1.9, d);

    vec2 lightDir = normalize(vec2(-0.32, -0.95));
    float topLight = clamp(dot(normal, lightDir), 0.0, 1.0);
    float bottomBounce = clamp(dot(normal, -lightDir), 0.0, 1.0);

    float fresnelRim = 0.22 + 0.80 * pow(topLight, 1.35) + 0.30 * pow(bottomBounce, 1.8);
    glassCol += vec3(0.96, 0.98, 1.0) * rimLine * fresnelRim * 0.72 * u_specular;
    glassCol += vec3(0.92, 0.96, 1.0) * innerCaustic * (0.14 * topLight + 0.04) * u_specular;

    // Interactive cursor-following specular spotlight across glass & edge
    if (u_mouse_active > 0.005) {
        vec2 mousePx = vec2(u_mouse_x, u_mouse_y);
        float mDist = length(px - mousePx);
        float surfSpot = exp(-(mDist * mDist) / (2.0 * 54.0 * 54.0));
        float rimSpot = exp(-(mDist * mDist) / (2.0 * 36.0 * 36.0)) * rimLine;
        glassCol += vec3(1.0) * (surfSpot * 0.16 + rimSpot * 0.68) * u_mouse_active * u_specular;
    }

    glassCol = clamp(glassCol, vec3(0.0), vec3(1.0));
    float outAlpha = mask * cogl_color_in.a;
    cogl_color_out = vec4(glassCol * outAlpha, outAlpha);
}
`;

const ZeroPrefWidget = GObject.registerClass(
class ZeroPrefWidget extends St.Widget {
    vfunc_get_preferred_width(_forHeight) {
        return [0, 0];
    }

    vfunc_get_preferred_height(_forWidth) {
        return [0, 0];
    }
});

export const LiquidGlassEffect = GObject.registerClass(
class LiquidGlassEffect extends Clutter.ShaderEffect {
    _init(params = {}) {
        super._init(params);
        this._radius = 24.0;
        this._refraction = 0.7;
        this._specular = 0.8;
        this._tintMode = 0.0;
        this._mouseX = 0.0;
        this._mouseY = 0.0;
        this._mouseActive = 0.0;
    }

    vfunc_get_static_snippet() {
        const snippet = Cogl.Snippet.new(
            Cogl.SnippetHook.FRAGMENT,
            LIQUID_GLASS_DECLARATIONS,
            null
        );
        snippet.set_replace(LIQUID_GLASS_SOURCE);
        return snippet;
    }

    setGlassParams({radius, refraction, specular, tintMode}) {
        this._radius = radius;
        this._refraction = refraction;
        this._specular = specular;
        this._tintMode = tintMode;
        this.queue_repaint();
    }

    setMouse(x, y, active) {
        this._mouseX = x;
        this._mouseY = y;
        this._mouseActive = active;
        this.queue_repaint();
    }

    vfunc_paint_target(node, paintContext) {
        const actor = this.actor;
        if (actor) {
            this.set_uniform_float('u_width', 1, [Math.max(actor.width, 2.0)]);
            this.set_uniform_float('u_height', 1, [Math.max(actor.height, 2.0)]);
            this.set_uniform_float('u_radius', 1, [this._radius]);
            this.set_uniform_float('u_refraction', 1, [this._refraction]);
            this.set_uniform_float('u_specular', 1, [this._specular]);
            this.set_uniform_float('u_tint_mode', 1, [this._tintMode]);
            this.set_uniform_float('u_mouse_x', 1, [this._mouseX]);
            this.set_uniform_float('u_mouse_y', 1, [this._mouseY]);
            this.set_uniform_float('u_mouse_active', 1, [this._mouseActive]);
        }

        super.vfunc_paint_target(node, paintContext);
    }
});

export class GlassIslandSurface {
    constructor(name, contentClassName, settings) {
        this._settings = settings;
        this._mouseActive = 0.0;
        this._mouseX = 0.0;
        this._mouseY = 0.0;
        this._mouseFadeId = 0;

        this.root = new St.Widget({
            name,
            style_class: `bottom-island-root ${contentClassName}-root`,
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        // Outer shader box reports [0,0] preferred size so island sizing is driven strictly by content
        this._glassShaderBox = new ZeroPrefWidget({
            style_class: 'bottom-island-glass-layer',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
            clip_to_allocation: true,
            visible: false,
        });

        this._glassBlurBox = new ZeroPrefWidget({
            x_expand: true,
            y_expand: true,
            clip_to_allocation: true,
        });

        this._blurEffect = new Shell.BlurEffect({
            name: 'liquid-blur',
            mode: Shell.BlurMode.ACTOR,
            radius: 18,
            brightness: 1.0,
        });
        this._glassBlurBox.add_effect(this._blurEffect);

        this._bgClone = null;
        if (Main.layoutManager?._backgroundGroup) {
            this._bgClone = new Clutter.Clone({
                source: Main.layoutManager._backgroundGroup,
            });
            this._glassBlurBox.add_child(this._bgClone);
        }

        this._glassShaderBox.add_child(this._glassBlurBox);

        this._glassEffect = new LiquidGlassEffect({name: 'liquid-glass'});
        this._glassShaderBox.add_effect(this._glassEffect);

        this.content = new St.BoxLayout({
            style_class: `bottom-island ${contentClassName}`,
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.root.add_child(this._glassShaderBox);
        this.root.add_child(this.content);

        // Interactive cursor spotlight tracking for Liquid Glass
        this.root.connectObject(
            'motion-event', (_actor, event) => {
                if (this._settings.get_boolean('liquid-glass'))
                    this._onPointerMove(event);
                return Clutter.EVENT_PROPAGATE;
            },
            'enter-event', (_actor, event) => {
                if (this._settings.get_boolean('liquid-glass'))
                    this._onPointerMove(event);
                return Clutter.EVENT_PROPAGATE;
            },
            'leave-event', () => {
                this._fadeOutSpotlight();
                return Clutter.EVENT_PROPAGATE;
            },
            this
        );
    }

    updateBackgroundOffset(stageX, stageY) {
        if (!this._bgClone)
            return;

        const targetX = -Math.round(stageX);
        const targetY = -Math.round(stageY);
        if (Math.round(this._bgClone.x) !== targetX || Math.round(this._bgClone.y) !== targetY)
            this._bgClone.set_position(targetX, targetY);
    }

    applySettings() {
        const isGlass = this._settings.get_boolean('liquid-glass');
        const height = this._settings.get_int('island-height');
        const radius = this._settings.get_int('border-radius');
        const opacity = this._settings.get_int('background-opacity') / 100.0;
        const showBorder = this._settings.get_boolean('show-border');

        this.root.set_style(`height: ${height}px; min-height: ${height}px; border-radius: ${radius}px;`);

        if (isGlass) {
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            const blurRadius = this._settings.get_int('glass-blur-radius');
            const refraction = this._settings.get_int('glass-refraction') / 100.0;
            const specular = this._settings.get_int('glass-specular') / 100.0;
            const styleStr = this._settings.get_string('liquid-glass-style');

            let tintMode = 0.0;
            if (styleStr === 'dark')
                tintMode = 1.0;
            else if (styleStr === 'frost')
                tintMode = 2.0;

            this._blurEffect.set({
                radius: blurRadius * scale,
                brightness: 1.0,
            });
            this._glassEffect.setGlassParams({
                radius,
                refraction,
                specular,
                tintMode,
            });

            this._glassShaderBox.show();
            this.content.add_style_class_name('liquid-glass-active');
            this.content.set_style([
                `height: ${height}px;`,
                `min-height: ${height}px;`,
                `border-radius: ${radius}px;`,
                'background-color: transparent;',
                'border: 1px solid transparent;',
            ].join(' '));
        } else {
            this._cancelFade();
            this._glassShaderBox.hide();
            this.content.remove_style_class_name('liquid-glass-active');

            const borderRule = showBorder
                ? 'border: 1px solid rgba(255, 255, 255, 0.12);'
                : 'border: 1px solid transparent;';

            this.content.set_style([
                `height: ${height}px;`,
                `min-height: ${height}px;`,
                `border-radius: ${radius}px;`,
                `background-color: rgba(36, 36, 38, ${opacity.toFixed(2)});`,
                borderRule,
            ].join(' '));
        }
    }

    _onPointerMove(event) {
        this._cancelFade();
        const [stageX, stageY] = event.get_coords();
        const [ok, localX, localY] = this.root.transform_stage_point(stageX, stageY);
        if (!ok)
            return;

        this._mouseX = localX;
        this._mouseY = localY;
        this._mouseActive = 1.0;
        this._glassEffect.setMouse(this._mouseX, this._mouseY, this._mouseActive);
    }

    _fadeOutSpotlight() {
        if (this._mouseActive <= 0.001)
            return;

        this._cancelFade();
        this._mouseFadeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            this._mouseActive = Math.max(0.0, this._mouseActive - 0.12);
            this._glassEffect?.setMouse(this._mouseX, this._mouseY, this._mouseActive);
            if (this._mouseActive <= 0.001) {
                this._mouseFadeId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _cancelFade() {
        if (this._mouseFadeId) {
            GLib.source_remove(this._mouseFadeId);
            this._mouseFadeId = 0;
        }
    }

    destroy() {
        this._cancelFade();
        this.root?.disconnectObject(this);

        if (this._glassShaderBox && this._glassEffect)
            this._glassShaderBox.remove_effect(this._glassEffect);
        if (this._glassBlurBox && this._blurEffect)
            this._glassBlurBox.remove_effect(this._blurEffect);

        this._bgClone?.destroy();
        this._bgClone = null;
        this._glassEffect = null;
        this._blurEffect = null;
        this._glassBlurBox = null;
        this._glassShaderBox = null;

        if (this.root) {
            if (this.root.get_parent())
                Main.layoutManager.removeChrome(this.root);
            this.root.destroy();
            this.root = null;
            this.content = null;
        }
    }
}
