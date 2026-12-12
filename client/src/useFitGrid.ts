import { useLayoutEffect, type RefObject } from 'react';

/**
 * Sizes a grid of same-shaped tiles to fit its box without scrolling: tries every column count
 * and keeps the one that gives the biggest tiles. Writes --cols and --tile-w on the element.
 * The tile shape comes from the element's --tile-aspect (width / height) so CSS can change it per screen size.
 */
export function useFitGrid(ref: RefObject<HTMLElement | null>, count: number) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || count < 1) return;

    const fit = () => {
      const style = getComputedStyle(el);
      const aspect = parseFloat(style.getPropertyValue('--tile-aspect')) || 4 / 3;
      const gap = parseFloat(style.columnGap) || 0;
      const W = el.clientWidth;
      const H = el.clientHeight;
      if (!W || !H) return;
      let best = { cols: 1, w: 0 };
      for (let cols = 1; cols <= count; cols++) {
        const rows = Math.ceil(count / cols);
        const w = Math.min((W - gap * (cols - 1)) / cols, ((H - gap * (rows - 1)) / rows) * aspect);
        if (w > best.w) best = { cols, w };
      }
      el.style.setProperty('--cols', String(best.cols));
      el.style.setProperty('--tile-w', `${Math.floor(best.w)}px`);
    };

    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, count]);
}
