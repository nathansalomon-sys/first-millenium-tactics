/**
 * Sharp drawing on high-density screens (an iPhone has 3 device pixels per CSS
 * pixel). The canvas is sized in device pixels and shown at CSS size, so every
 * screen measurement in the scenes is in device pixels: multiply CSS-pixel
 * sizes (fonts, bars, touch distances) by DPR.
 */
export const DPR = Math.min(Math.max(1, window.devicePixelRatio || 1), 3);

/** A size given in CSS pixels, converted to canvas pixels. */
export function px(cssPixels: number): number {
  return cssPixels * DPR;
}
