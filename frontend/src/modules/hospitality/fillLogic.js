/** Space left below `top` on a screen `screen` pixels tall, never less than `min`. The gap is the page's bottom padding. */
export const fillHeight = (screen, top, min, gap = 16) => Math.max(min, Math.floor(screen - top - gap))
