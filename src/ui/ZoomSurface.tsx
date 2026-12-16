import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { wheelZoom } from './zoom';

type Anchor = {
  element: Element;
  clientX: number;
  clientY: number;
  u: number | null;
  v: number | null;
  stickyY: boolean;
};

function isScrollbarHit(el: Element, event: PointerEvent) {
  const rect = el.getBoundingClientRect();
  return (el.scrollWidth > el.clientWidth && event.clientY >= rect.top + el.clientHeight)
    || (el.scrollHeight > el.clientHeight && event.clientX >= rect.left + el.clientWidth);
}

function hasStickyAncestor(element: Element, stopAt: Element) {
  for (let el: Element | null = element; el && el !== stopAt; el = el.parentElement) {
    if (getComputedStyle(el).position === 'sticky') return true;
  }
  return false;
}

function isBackground(target: Element) {
  if (target.closest('button, a, input, textarea, select, summary, [contenteditable], [role="button"], [data-zoom-anchor], .function-map-link')) return false;
  return target.matches('svg, rect, line, path, div, section, main, [data-zoom-surface]')
    && !Array.from(target.childNodes).some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
}

// Capture Ctrl/Cmd + wheel across the active canvas scroll pane so zooming out never
// drops off a shrinking SVG into native scrolling, and anchor only inside the diagram's scrollers.
export function ZoomSurface({
  zoom,
  change,
  children,
  reflow = false,
  onFit,
}: {
  zoom: number;
  change: (zoom: number) => void;
  children: React.ReactNode;
  reflow?: boolean;
  onFit?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const changeRef = useRef(change);
  changeRef.current = change;
  const pendingZoom = useRef(zoom);
  const anchor = useRef<Anchor | null>(null);

  useEffect(() => {
    const root = ref.current!;
    const container = root.closest<HTMLElement>('.panel-scroll') ?? root;
    let space = false, spaceDrag = false, suppressClick = false;
    let drag: { id: number; startX: number; startY: number; x: number; y: number; moved: boolean; horizontal: Element; vertical: Element; capture: Element } | undefined;
    function key(event: KeyboardEvent) {
      if (event.code !== 'Space') return;
      if (event.type === 'keyup') {
        if (spaceDrag) event.preventDefault();
        space = spaceDrag = false;
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      space = !target?.closest('input, textarea, select, [contenteditable]');
      if (space && container.matches(':hover') && !target?.closest('button, [role="button"], summary')) event.preventDefault();
    }
    function start(event: PointerEvent) {
      if (!(event.target instanceof Element)) return;
      const target = event.target;
      const forced = event.button === 1 || (space && event.button === 0);
      if (drag || (!forced && (event.button !== 0 || !isBackground(target)))) return;
      const surface = target.closest('[data-zoom-surface]');
      if (!surface) return;
      if (!forced && (isScrollbarHit(container, event) || (surface !== container && isScrollbarHit(surface, event)))) return;
      // A diagram may scroll horizontally inside a vertically scrolling panel.
      const style = getComputedStyle(surface);
      const horizontal = /auto|scroll/.test(style.overflowX) && surface.scrollWidth > surface.clientWidth ? surface : container;
      const vertical = /auto|scroll/.test(style.overflowY) && surface.scrollHeight > surface.clientHeight ? surface : container;
      const capture = forced ? root : target;
      drag = {
        id: event.pointerId, startX: event.clientX, startY: event.clientY,
        x: event.clientX + horizontal.scrollLeft, y: event.clientY + vertical.scrollTop,
        moved: false, horizontal, vertical, capture,
      };
      spaceDrag = space;
      suppressClick = false;
      event.preventDefault();
      if (forced) event.stopPropagation();
      capture.setPointerCapture(event.pointerId);
      container.style.cursor = 'grabbing';
    }
    function move(event: PointerEvent) {
      if (drag?.id !== event.pointerId) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4) drag.moved = true;
      drag.horizontal.scrollLeft = drag.x - event.clientX;
      drag.vertical.scrollTop = drag.y - event.clientY;
    }
    function finish() {
      if (!drag) return;
      if (drag.moved) suppressClick = true;
      if (drag.capture.hasPointerCapture(drag.id)) drag.capture.releasePointerCapture(drag.id);
      drag = undefined;
      container.style.cursor = '';
    }
    function consumeClick(event: MouseEvent) {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    }
    function blur() { space = spaceDrag = suppressClick = false; finish(); }
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    window.addEventListener('keydown', key, options);
    window.addEventListener('keyup', key, options);
    window.addEventListener('blur', blur, { signal: controller.signal });
    container.addEventListener('pointerdown', start, options);
    container.addEventListener('pointermove', move, options);
    container.addEventListener('click', consumeClick, options);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      container.addEventListener(type, event => { if (event.pointerId === drag?.id) finish(); }, options);
    }
    return () => { controller.abort(); finish(); };
  }, []);

  useEffect(() => {
    const root = ref.current!;
    const container = root.closest<HTMLElement>('.panel-scroll') ?? root;
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return;
      const target = event.target instanceof Element ? event.target : null;
      const surface = target?.closest('[data-zoom-surface]') ?? root.querySelector('[data-zoom-surface]');
      if (!surface) return;
      event.preventDefault();
      const current = pendingZoom.current;
      const next = wheelZoom(current, event.deltaY, event.deltaMode);
      if (next === current) return;
      pendingZoom.current = next;
      if (!anchor.current || Math.abs(event.clientX - anchor.current.clientX) > 1 || Math.abs(event.clientY - anchor.current.clientY) > 1) {
        const element =
          target?.closest('[data-zoom-anchor]') ??
          target?.closest('[data-zoom-sticky]') ??
          surface.querySelector('[data-zoom-content]') ??
          surface;
        const box = element.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) {
          const insideX = event.clientX >= box.left && event.clientX <= box.right;
          const insideY = event.clientY >= box.top && event.clientY <= box.bottom;
          anchor.current = {
            element,
            clientX: event.clientX,
            clientY: event.clientY,
            u: insideX ? (event.clientX - box.left) / box.width : null,
            v: insideY ? (event.clientY - box.top) / box.height : null,
            stickyY: hasStickyAncestor(element, root),
          };
        }
      }
      changeRef.current(next);
    };
    container.addEventListener('wheel', wheel, { passive: false });
    return () => container.removeEventListener('wheel', wheel);
  }, []);

  useLayoutEffect(() => {
    pendingZoom.current = zoom;
    const a = anchor.current;
    anchor.current = null;
    if (!a || !a.element.isConnected) return;
    let handledX = a.u === null;
    let handledY = a.v === null || a.stickyY;
    for (let el = a.element.parentElement; el && (!handledX || !handledY); el = el.parentElement) {
      const style = getComputedStyle(el);
      const isSurface = el.hasAttribute('data-zoom-surface');
      const canX = !handledX && /(auto|scroll)/.test(style.overflowX) && (el.scrollWidth > el.clientWidth || el.scrollLeft > 0 || isSurface);
      const canY =
        !handledY &&
        /(auto|scroll)/.test(style.overflowY) &&
        (el.scrollHeight > el.clientHeight || el.scrollTop > 0 || (isSurface && style.maxHeight !== 'none'));
      if (!canX && !canY) continue;
      const box = a.element.getBoundingClientRect();
      if (canX && a.u !== null) {
        el.scrollLeft += box.left + a.u * box.width - a.clientX;
        handledX = true;
      }
      if (canY && a.v !== null) {
        el.scrollTop += box.top + a.v * box.height - a.clientY;
        handledY = true;
      }
    }
  }, [zoom]);

  // Reserve trailing pan space as the diagram grows. Without it a diagram that
  // initially fits the pane cannot scroll far enough to keep the cursor anchor.
  return (
    <div ref={ref} className="zoom-surface" onDoubleClick={event => { if (onFit && event.target instanceof Element && event.target.closest('[data-zoom-surface]') && isBackground(event.target)) onFit(); }}
      style={{ width: '100%', boxSizing: 'content-box', paddingRight: reflow ? 0 : Math.max(0, zoom - 1) * 650 }}>
      {children}
    </div>
  );
}
