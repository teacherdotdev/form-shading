// Splits the drawing area into panels: one big drawing, or the four shading
// techniques side by side in Compare view. The Value scale sits at the top of
// the drawing area, and the bottom is kept clear for the floating toolbar.

import { TECHNIQUES, type Technique } from "../domain/settings";
import type { Panel, Rect } from "../render/stage";

export interface LaidOutPanel extends Panel {
  /** The whole cell, caption included. */
  cell: Rect;
}

const CAPTION = 30;
/** Room left at the bottom of the drawing area for the canvas toolbar. */
export const TOOLBAR_SPACE = 80;
/** Space above the single Value scale, for its "Value scale" caption. */
const SCALE_TOP = 26;

export function layoutPanels(
  width: number,
  height: number,
  compare: boolean,
  technique: Technique,
  /**
   * Hide controls: no toolbar or Value scale. Each view is then the room the
   * drawing is centred in (see hideControls.ts), not where it is framed.
   */
  bare = false,
): LaidOutPanel[] {
  const usable = height - (bare ? 0 : TOOLBAR_SPACE);
  if (width < 10 || usable < 10) return [];
  if (!compare && bare) {
    return [
      {
        technique,
        cell: { x: 0, y: 0, width, height },
        view: { x: 0, y: 0, width, height },
        scale: null,
      },
    ];
  }
  if (!compare) {
    const scaleH = Math.round(Math.min(40, Math.max(26, height * 0.06)));
    const scaleW = Math.round(Math.min(380, width * 0.6));
    const top = SCALE_TOP + scaleH + 12;
    return [
      {
        technique,
        cell: { x: 0, y: 0, width, height },
        view: { x: 0, y: top, width, height: usable - top },
        scale: {
          x: Math.round((width - scaleW) / 2),
          y: SCALE_TOP,
          width: scaleW,
          height: scaleH,
        },
      },
    ];
  }
  const wide = width / usable > 2.1;
  const cols = wide ? 4 : 2;
  const rows = wide ? 1 : 2;
  const cw = Math.floor(width / cols);
  const ch = Math.floor(usable / rows);
  return TECHNIQUES.map((t, i) => {
    const cx = (i % cols) * cw;
    const cy = Math.floor(i / cols) * ch;
    const scaleH = bare ? 0 : Math.round(Math.min(26, Math.max(16, ch * 0.06)));
    const scaleW = Math.round(Math.min(220, cw * 0.62));
    const gap = 8;
    // Caption, then the cell's own Value scale, then the drawing.
    const top = CAPTION + scaleH + (bare ? 0 : gap);
    return {
      technique: t,
      cell: { x: cx, y: cy, width: cw, height: ch },
      view: {
        x: cx,
        y: cy + top,
        width: cw,
        height: ch - top - (bare ? 0 : gap),
      },
      scale: bare
        ? null
        : {
            x: cx + Math.round((cw - scaleW) / 2),
            y: cy + CAPTION,
            width: scaleW,
            height: scaleH,
          },
    };
  });
}
