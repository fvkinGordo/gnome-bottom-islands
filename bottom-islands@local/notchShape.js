import Clutter from 'gi://Clutter';
import St from 'gi://St';

/**
 * Draws a concave quarter-circle "ear" (inverted rounded corner) so the bottom
 * notch curves smoothly into the bottom edge of the monitor like a MacBook notch.
 */
export function createNotchEar(side, size = 14) {
    const area = new St.DrawingArea({
        style_class: `bottom-notch-ear bottom-notch-ear-${side}`,
        width: size,
        height: size,
        y_align: Clutter.ActorAlign.END,
        reactive: false,
    });

    area._notchSide = side;
    area._notchSize = size;
    area._notchColor = [28 / 255, 28 / 255, 32 / 255, 0.94];
    area._notchBorder = [1, 1, 1, 0.14];
    area._notchShowBorder = true;

    area.connect('repaint', widget => {
        const cr = widget.get_context();
        const [w, h] = widget.get_surface_size();
        const [r, g, b, a] = widget._notchColor;
        const [br, bg, bb, ba] = widget._notchBorder;
        const isLeft = widget._notchSide === 'left';

        const rad = Math.min(w, h);

        // Build closed concave wing shape flush against the inner side and bottom edge
        // Note: Cairo Y axis points downward, so angle 0 = +X, PI/2 = +Y, PI = -X.
        cr.newPath();
        if (isLeft) {
            // Solid at bottom-right (w, h); concave arc from (w, 0) to (0, h) around center (0, 0)
            cr.moveTo(w, h);
            cr.lineTo(w, 0);
            cr.arc(0, 0, rad, 0, Math.PI / 2);
            cr.closePath();
        } else {
            // Solid at bottom-left (0, h); concave arc from (0, 0) to (w, h) around center (w, 0)
            cr.moveTo(0, h);
            cr.lineTo(0, 0);
            cr.arcNegative(w, 0, rad, Math.PI, Math.PI / 2);
            cr.closePath();
        }

        cr.setSourceRGBA(r, g, b, a);
        cr.fill();

        if (widget._notchShowBorder && ba > 0) {
            cr.newPath();
            if (isLeft)
                cr.arc(0, 0, Math.max(0.5, rad - 0.5), 0, Math.PI / 2);
            else
                cr.arcNegative(w, 0, Math.max(0.5, rad - 0.5), Math.PI, Math.PI / 2);
            cr.setSourceRGBA(br, bg, bb, ba);
            cr.setLineWidth(1.0);
            cr.stroke();
        }

        cr.$dispose();
    });

    return area;
}

export function updateNotchEar(area, size, colorRgba, showBorder, borderRgba) {
    if (!area)
        return;

    const clampedSize = Math.max(0, Math.round(size));
    area._notchSize = clampedSize;
    area._notchColor = colorRgba;
    area._notchShowBorder = Boolean(showBorder);
    area._notchBorder = borderRgba;

    if (clampedSize <= 0) {
        area.hide();
        return;
    }

    area.set_size(clampedSize, clampedSize);
    area.show();
    area.queue_repaint();
}
