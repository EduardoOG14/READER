import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Play, BookOpen, Layers, SlidersHorizontal, Lock, Bell } from 'lucide-react';
import type { Book } from '../types';
import { isCoarseTouchDevice, isPerfLiteActive } from '../services/devicePerformance';

export interface CoverOriginRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ShelfItem {
  id: string;
  title: string;
  subtitle: string;
  yearOrMeta: string;
  coverUrl?: string;
  coverGradient?: { from: string; to: string; accent: string };
  formatBadge?: string;
  progress: number;
  primaryBook?: Book;
  seriesName?: string;
  chapterCount?: number;
  isLockedDownloading?: boolean;
  newEpisodesCount?: number;
}

interface CurvedShelfViewProps {
  items: ShelfItem[];
  onOpenBook?: (book: Book) => void;
  onOpenDetail?: (book: Book, originRect?: CoverOriginRect) => void;
  onOpenSeries?: (seriesName: string) => void;
  onDownloadNewEpisodes?: (item: ShelfItem) => void;
  onActiveItemChange?: (item: ShelfItem, index: number) => void;
  onItemClick?: (item: ShelfItem, originRect?: CoverOriginRect) => void;
  onPlayClick?: (item: ShelfItem) => void;
  compact?: boolean;
  hideCaption?: boolean;
}

const smoothstep = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};

export const CurvedShelfView: React.FC<CurvedShelfViewProps> = ({
  items,
  onOpenBook,
  onOpenDetail,
  onOpenSeries,
  onDownloadNewEpisodes,
  onActiveItemChange,
  onItemClick,
  onPlayClick,
  compact = false,
  hideCaption = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const tapeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const coverFaceRefs = useRef<(HTMLDivElement | null)[]>([]);
  const playRingRef = useRef<HTMLButtonElement>(null);
  const optionsRingRef = useRef<HTMLButtonElement>(null);
  const timelineDotRef = useRef<HTMLDivElement>(null);
  const titleMaskRef = useRef<HTMLDivElement>(null);
  const subMaskRef = useRef<HTMLDivElement>(null);

  const count = items.length;
  const startAtZero = compact || count > 24;

  // Build virtual slots: when count >= 25, 1 copy is enough for full infinite circular shelf
  const virtualSlots = useMemo(() => {
    if (count === 0) return [];
    if (count === 1) return [{ item: items[0], realIdx: 0, vIdx: 0 }];
    const copies = count >= 25 ? 1 : Math.max(3, Math.ceil(24 / count));
    const list: { item: ShelfItem; realIdx: number; vIdx: number }[] = [];
    let vIdx = 0;
    for (let c = 0; c < copies; c++) {
      for (let i = 0; i < count; i++) {
        list.push({ item: items[i], realIdx: i, vIdx: vIdx++ });
      }
    }
    return list;
  }, [items, count]);

  const totalV = virtualSlots.length;
  const initialReal = count > 1 ? (startAtZero ? 0 : Math.floor(count / 2) % count) : 0;
  const initialVirtual = count > 1 && totalV > count ? initialReal + count : initialReal;

  const [activeRealIdx, setActiveRealIdx] = useState<number>(initialReal);
  const [failedCovers, setFailedCovers] = useState<Record<string, true>>({});

  // Sliding window of mounted slots around activeRealIdx (smaller on mobile/low-end phones for smooth GPU compositing)
  const isTouch = isCoarseTouchDevice();
  const isLite = isPerfLiteActive();
  const windowRadius = isLite ? 7 : isTouch ? 9 : 15;

  const visibleSlots = useMemo(() => {
    if (totalV <= windowRadius * 2 + 2) return virtualSlots;
    const seen = new Set<number>();
    const slice: { item: ShelfItem; realIdx: number; vIdx: number }[] = [];
    for (let offset = -windowRadius; offset <= windowRadius; offset++) {
      const vIdx = ((activeRealIdx + offset) % totalV + totalV) % totalV;
      if (!seen.has(vIdx) && virtualSlots[vIdx]) {
        seen.add(vIdx);
        slice.push(virtualSlots[vIdx]);
      }
    }
    return slice;
  }, [virtualSlots, totalV, activeRealIdx, windowRadius]);

  const visibleVIndicesRef = useRef<number[]>([]);
  const wakeRef = useRef<(() => void) | null>(null);
  const drawNowRef = useRef<(() => void) | null>(null);
  const prevCountRef = useRef<number>(count);
  const prevFirstIdRef = useRef<string | undefined>(items[0]?.id);

  // Mutable animation state inside ref for 60fps single rAF loop
  const animState = useRef({
    s: initialVirtual,
    T: initialVirtual,
    dotPos: initialReal,
    tiltX: 0,
    tiltY: 0,
    mx: 0,
    my: 0,
    hoveredV: -1,
    lifts: new Float32Array(Math.max(1, totalV)),
    dragging: false,
    dragStartX: 0,
    dragT0: initialVirtual,
    movedAfterDown: false,
    lastActiveIdx: initialReal,
    wheelTimer: 0 as any,
  });

  // Reset position only when list identity changes or shrinks, preserving scroll when appending pages
  useEffect(() => {
    const st = animState.current;
    const firstId = items[0]?.id;
    const appendedOnly =
      count >= prevCountRef.current &&
      prevCountRef.current > 0 &&
      firstId !== undefined &&
      firstId === prevFirstIdRef.current &&
      !(prevCountRef.current < 25 && count >= 25);

    prevCountRef.current = count;
    prevFirstIdRef.current = firstId;

    if (appendedOnly) {
      const nextLifts = new Float32Array(Math.max(1, totalV));
      nextLifts.set(st.lifts.subarray(0, nextLifts.length));
      st.lifts = nextLifts;
      return;
    }

    const realStart = count > 1 ? (compact || count > 24 ? 0 : Math.floor(count / 2) % count) : 0;
    const startIdx = count > 1 && totalV > count ? realStart + count : realStart;
    st.s = startIdx;
    st.T = startIdx;
    st.dotPos = realStart;
    st.lifts = new Float32Array(Math.max(1, totalV));
    st.lastActiveIdx = realStart;
    setActiveRealIdx(realStart);
    wakeRef.current?.();
  }, [count, totalV, compact, items]);

  // Notify parent whenever centered item changes
  useEffect(() => {
    if (items[activeRealIdx] && onActiveItemChange) {
      onActiveItemChange(items[activeRealIdx], activeRealIdx);
    }
  }, [activeRealIdx, items, onActiveItemChange]);

  // Swap caption text with mask slide when activeRealIdx changes
  useEffect(() => {
    const st = animState.current;
    const dir = st.T >= st.s ? 1 : -1;
    const reduced =
      isPerfLiteActive() || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    [titleMaskRef.current, subMaskRef.current].forEach(el => {
      if (!el) return;
      el.animate(
        [
          { transform: `translateY(${dir * 105}%)` },
          { transform: 'translateY(0%)' },
        ],
        {
          duration: 480,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          fill: 'both',
        }
      );
    });
  }, [activeRealIdx]);

  // Synchronously position newly mounted slots BEFORE browser paint to eliminate flicker/vanishing covers
  useLayoutEffect(() => {
    visibleVIndicesRef.current = visibleSlots.map(s => s.vIdx);
    drawNowRef.current?.();
    wakeRef.current?.();
  }, [visibleSlots]);

  // Core 3D Arc Geometry & On-Demand requestAnimationFrame Loop (sleeps at 0% CPU when idle)
  useEffect(() => {
    if (count === 0) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const touchOnly = isCoarseTouchDevice();
    let rafId = 0;
    let lastTime = performance.now();

    // Cached geometry dimensions recalculated ONLY on ResizeObserver (never read inside rAF)
    let W = 0;
    let CH = 0;
    let boxLeft = 0;
    let boxTop = 0;
    let H = 260;
    let ws = 44;
    let d = 136;
    let gap = 9;
    let U = 340;
    const P = 1400;
    let cy = 0;
    let XS = new Float32Array(1);

    const measureGeometry = () => {
      const box = containerRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      W = rect.width || window.innerWidth;
      CH = rect.height || 520;
      boxLeft = rect.left;
      boxTop = rect.top;
      const isPhone = W <= 767;
      if (compact) {
        H = isPhone
          ? Math.max(170, Math.min(W * 0.62, CH * 0.78))
          : Math.max(210, Math.min(CH * 0.78, W * 0.28));
      } else {
        H = isPhone
          ? Math.max(175, Math.min(W * 0.56, CH * 0.44))
          : Math.max(210, Math.min(CH * 0.50, W * 0.26));
      }
      ws = (H * 142) / 840;
      d = (H * 474) / 900;
      gap = H * 0.035;
      U = isPhone ? H * 1.05 : H * 1.3;
      cy = compact ? CH * 0.48 : CH * 0.41;

      if (stageRef.current) {
        stageRef.current.style.setProperty('--shelf-h', `${H}px`);
        stageRef.current.style.setProperty('--shelf-ws', `${ws}px`);
        stageRef.current.style.setProperty('--shelf-d', `${d}px`);
      }

      const steps = Math.ceil((3 * U) / 2) + 2;
      XS = new Float32Array(steps);
      let acc = 0;
      for (let i = 0; i < steps; i++) {
        XS[i] = acc;
        const u = i * 2;
        acc += 2 / (1 + Math.pow(u / U, 1.6));
      }
    };

    measureGeometry();
    const ro = new ResizeObserver(() => {
      measureGeometry();
      wake();
    });
    if (containerRef.current) ro.observe(containerRef.current);

    const scl = (u: number) => 1 / (1 + Math.pow(Math.abs(u) / U, 1.6));
    const xsc = (u: number) => {
      const absU = Math.abs(u);
      const idx = absU / 2;
      const i0 = Math.min(XS.length - 2, Math.floor(idx));
      const frac = idx - i0;
      const val = XS[i0] + (XS[i0 + 1] - XS[i0]) * frac;
      return (u < 0 ? -1 : 1) * val;
    };

    const B = (r: number) => {
      if (Math.abs(r) >= 1) return r >= 1 ? 0.5 : -0.5;
      return (r + Math.sin(Math.PI * r) / Math.PI) / 2;
    };

    const F = (r: number) =>
      r * (ws + gap) + (d - ws + 1.4 * gap) * B(r);

    const rel = (v: number, s: number) => {
      if (totalV <= 1) return 0;
      let r = ((v - s) % totalV + totalV) % totalV;
      if (r >= totalV / 2) r -= totalV;
      return r;
    };

    const frame = (now: number) => {
      rafId = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const st = animState.current;
      const liteMode = isPerfLiteActive();
      const instantMode = Boolean(reducedMotion || liteMode);

      // Spring integration (faster settle on lite devices to cut active frames)
      if (reducedMotion) {
        st.s = st.T;
      } else {
        const k = st.dragging ? 20 : liteMode ? 9.5 : 5.2;
        st.s += (st.T - st.s) * (1 - Math.exp(-k * dt));
        if (!st.dragging && Math.abs(st.T - st.s) < 0.0015) {
          st.s = st.T;
        }
      }

      // Keep s within safe range for infinite modular wrapping
      if (count > 1 && totalV > 0) {
        if (st.s >= totalV || st.s < 0) {
          const shift = Math.floor(st.s / totalV) * totalV;
          st.s -= shift;
          st.T -= shift;
        }
      }

      // Active film index
      const nearest = count > 1 ? ((Math.round(st.s) % count) + count) % count : 0;
      if (nearest !== st.lastActiveIdx) {
        st.lastActiveIdx = nearest;
        setActiveRealIdx(nearest);
      }

      // Pointer tilt only on desktop fine pointers (disabled on touch phones)
      let targetTiltY = 0;
      let targetTiltX = 0;
      if (!touchOnly && !liteMode) {
        const localX = st.mx - boxLeft;
        const localY = st.my - boxTop;
        const isSettled = Math.abs(st.T - st.s) < 0.3;
        const onCover =
          isSettled &&
          Math.abs(localX - W / 2) < 0.55 * d &&
          Math.abs(localY - cy) < 0.55 * H;

        targetTiltY = ((localX - W / 2) / Math.max(1, W)) * 4;
        if (onCover) {
          targetTiltY = ((localX - W / 2) / (0.55 * d)) * 8;
          targetTiltX = -((localY - cy) / (H / 2)) * 5;
        }
        const tiltEase = reducedMotion ? 1 : 1 - Math.exp(-7 * dt);
        st.tiltY += (targetTiltY - st.tiltY) * tiltEase;
        st.tiltX += (targetTiltX - st.tiltX) * tiltEase;
      } else {
        st.tiltY = 0;
        st.tiltX = 0;
      }

      const maxEdgeU = U * (liteMode || touchOnly ? 1.45 : 1.95);
      let anyLiftMoving = false;

      // Render only mounted virtual tapes in visible window
      const mountedIndices = visibleVIndicesRef.current;
      for (let i = 0; i < mountedIndices.length; i++) {
        const v = mountedIndices[i];
        const el = tapeRefs.current[v];
        if (!el) continue;

        const r = rel(v, st.s);
        const o = smoothstep(Math.max(0, 1 - Math.abs(r)));
        const u = F(r);

        if (Math.abs(u) > maxEdgeU) {
          if (el.style.display !== 'none') el.style.display = 'none';
          continue;
        }
        if (el.style.display !== 'block') el.style.display = 'block';

        // Hover lift ease (skipped on touch phones)
        let lift = 0;
        if (!touchOnly && !liteMode) {
          const isHovered = st.hoveredV === v && Math.abs(r) > 0.5;
          const targetLift = isHovered ? 1 : 0;
          const liftEase = reducedMotion ? 1 : 1 - Math.exp(-12 * dt);
          st.lifts[v] += (targetLift - st.lifts[v]) * liftEase;
          lift = st.lifts[v];
          if (Math.abs(targetLift - lift) > 0.005) anyLiftMoving = true;
        }

        const sc = scl(u);
        const kInv = 1 / sc;
        const z = P * (1 - kInv) + o * H * 0.1;
        const x = xsc(u) * kInv;
        const y = (H * 0.5 * (1 - sc) * 0.42 + o * H * 0.012 - lift * H * 0.05) * kInv;

        const rotY =
          (u < 0 ? -1 : 1) * Math.min(1, Math.abs(u) / U) * 26 * (1 - o) -
          90 * o +
          st.tiltY * o;
        const rotX = st.tiltX * o;

        if (liteMode) {
          el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, ${Math.round(z)}px) rotateY(${rotY.toFixed(1)}deg)`;
        } else {
          el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
        }
        el.style.zIndex = String(Math.round(3000 + z));

        if (!liteMode) {
          const spineEl = el.firstElementChild as HTMLElement | null;
          const coverEl = el.lastElementChild as HTMLElement | null;
          if (spineEl) {
            spineEl.style.setProperty('--shade', (Math.min(0.6, o * 0.55 + (1 - sc) * 0.32)).toFixed(2));
          }
          if (coverEl) {
            coverEl.style.setProperty('--shade', ((1 - o) * 0.82).toFixed(2));
          }
        }
      }

      // Play & Options rings positioning & scale
      const ringScale = smoothstep(Math.max(0, 1 - Math.abs(st.T - st.s) * 3));
      const ringLeft = W / 2 - d / 2 - 6;
      const playTop = cy + 0.36 * H;
      if (playRingRef.current) {
        playRingRef.current.style.left = `${ringLeft}px`;
        playRingRef.current.style.top = `${playTop}px`;
        playRingRef.current.style.transform = `translate(-50%, -50%) scale(${ringScale.toFixed(3)})`;
        playRingRef.current.style.pointerEvents = ringScale > 0.5 ? 'auto' : 'none';
      }
      if (optionsRingRef.current) {
        optionsRingRef.current.style.left = `${ringLeft}px`;
        optionsRingRef.current.style.top = `${playTop - 48}px`;
        optionsRingRef.current.style.transform = `translate(-50%, -50%) scale(${ringScale.toFixed(3)})`;
        optionsRingRef.current.style.pointerEvents = ringScale > 0.5 ? 'auto' : 'none';
      }

      // Timeline dot smooth glide
      let dotMoving = false;
      if (timelineDotRef.current && count > 1) {
        const targetPos = nearest;
        if (Math.abs(targetPos - st.dotPos) > Math.max(4, count * 0.45) || instantMode) {
          st.dotPos = targetPos;
        } else {
          st.dotPos += (targetPos - st.dotPos) * (1 - Math.exp(-14 * dt));
          if (Math.abs(targetPos - st.dotPos) < 0.01) st.dotPos = targetPos;
          else dotMoving = true;
        }
        const pct = (st.dotPos / Math.max(1, count - 1)) * 100;
        timelineDotRef.current.style.left = `${pct.toFixed(2)}%`;
      }

      // Sleep rAF completely once animation settles so idle uses 0% CPU/GPU
      const stillGliding = st.dragging || Math.abs(st.T - st.s) >= 0.0015;
      const tiltMoving =
        !touchOnly &&
        !liteMode &&
        (Math.abs(targetTiltY - st.tiltY) >= 0.02 || Math.abs(targetTiltX - st.tiltX) >= 0.02);

      if (stillGliding || tiltMoving || anyLiftMoving || dotMoving) {
        rafId = requestAnimationFrame(frame);
      }
    };

    const wake = () => {
      if (!rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(frame);
      }
    };
    drawNowRef.current = () => {
      lastTime = performance.now();
      frame(lastTime);
    };
    wakeRef.current = wake;
    drawNowRef.current();
    wake();

    return () => {
      drawNowRef.current = null;
      wakeRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [count, totalV, compact]);

  const triggerPrimaryDetail = (item: ShelfItem, rect?: CoverOriginRect) => {
    if (onItemClick) {
      onItemClick(item, rect);
    } else if (item.primaryBook && onOpenDetail) {
      onOpenDetail(item.primaryBook, rect);
    }
  };

  const triggerPrimaryPlay = (item: ShelfItem) => {
    if (onPlayClick) {
      onPlayClick(item);
    } else if (item.primaryBook && onOpenBook) {
      onOpenBook(item.primaryBook);
    }
  };

  const getActiveCoverRect = (): CoverOriginRect | undefined => {
    let bestV = -1;
    let bestDist = Infinity;
    const st = animState.current;
    for (const slot of visibleSlots) {
      if (slot.realIdx !== activeRealIdx) continue;
      let dist = ((slot.vIdx - st.s) % totalV + totalV) % totalV;
      if (dist >= totalV / 2) dist -= totalV;
      const absD = Math.abs(dist);
      if (absD < bestDist) {
        bestDist = absD;
        bestV = slot.vIdx;
      }
    }
    const rect = bestV >= 0 ? coverFaceRefs.current[bestV]?.getBoundingClientRect() : undefined;
    return rect ? { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left } : undefined;
  };

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight') {
        animState.current.T += 1;
        wakeRef.current?.();
      } else if (e.key === 'ArrowLeft') {
        animState.current.T -= 1;
        wakeRef.current?.();
      } else if (e.key === 'Enter' && items[activeRealIdx]) {
        triggerPrimaryDetail(items[activeRealIdx], getActiveCoverRect());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeRealIdx, items, visibleSlots]);

  if (count === 0) return null;

  const activeItem = items[activeRealIdx] || items[0];

  const handlePointerDown = (e: React.PointerEvent) => {
    animState.current.dragging = true;
    animState.current.dragStartX = e.clientX;
    animState.current.dragT0 = animState.current.T;
    animState.current.movedAfterDown = false;
    wakeRef.current?.();
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    animState.current.mx = e.clientX;
    animState.current.my = e.clientY;
    if (!animState.current.dragging) {
      if (!isTouch && !isLite) wakeRef.current?.();
      return;
    }
    const dx = e.clientX - animState.current.dragStartX;
    if (Math.abs(dx) > 5) {
      animState.current.movedAfterDown = true;
      const stepPx = 56;
      animState.current.T = animState.current.dragT0 - dx / stepPx;
      wakeRef.current?.();
    }
  };

  const handlePointerUp = () => {
    if (animState.current.dragging) {
      animState.current.dragging = false;
      animState.current.T = Math.round(animState.current.T);
      wakeRef.current?.();
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(delta) < 2) return;
    animState.current.T += (delta / 80) * 0.55;
    wakeRef.current?.();
    clearTimeout(animState.current.wheelTimer);
    animState.current.wheelTimer = setTimeout(() => {
      animState.current.T = Math.round(animState.current.T);
      wakeRef.current?.();
    }, 150);
  };

  const handleTapeClick = (vIdx: number, realIdx: number) => {
    if (animState.current.movedAfterDown) return;
    const st = animState.current;
    // Compute relative offset from current T
    let r = ((vIdx - st.s) % totalV + totalV) % totalV;
    if (r >= totalV / 2) r -= totalV;

    if (Math.abs(r) < 0.45 && realIdx === activeRealIdx) {
      const rect = coverFaceRefs.current[vIdx]?.getBoundingClientRect();
      triggerPrimaryDetail(
        items[realIdx],
        rect ? { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left } : undefined
      );
    } else {
      st.T = Math.round(st.T + r);
      wakeRef.current?.();
    }
  };

  const jumpToIndex = (targetRealIdx: number) => {
    if (count <= 1) return;
    const st = animState.current;
    const currentReal = ((Math.round(st.T) % count) + count) % count;
    let diff = targetRealIdx - currentReal;
    if (diff > count / 2) diff -= count;
    if (diff < -count / 2) diff += count;
    st.T = Math.round(st.T) + diff;
    wakeRef.current?.();
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => {
        handlePointerUp();
        animState.current.hoveredV = -1;
      }}
      onWheel={handleWheel}
      className={`relative w-full overflow-hidden select-none touch-pan-y ${
        compact
          ? 'h-full min-h-[210px]'
          : 'h-[calc(100vh-290px)] min-h-[320px] max-h-[650px]'
      }`}
    >
      {/* Background Halftone Kanji Columns */}
      <div
        aria-hidden="true"
        className="shelf-halftone-kanji absolute left-[2.5vw] top-[8%] text-[17vw] md:text-[min(17vh,11vw)] pointer-events-none z-[1] opacity-85"
      >
        読書
      </div>
      <div
        aria-hidden="true"
        className="shelf-halftone-kanji absolute right-[2.5vw] top-[5%] text-[17vw] md:text-[min(17vh,11vw)] pointer-events-none z-[1] opacity-85"
      >
        の記憶
      </div>

      {/* Floor Shadow under Curved Shelf */}
      <div
        aria-hidden="true"
        className="absolute left-1/2 -translate-x-1/2 pointer-events-none z-[2]"
        style={{
          top: compact ? '78%' : '62%',
          width: 'min(94vw, 920px)',
          height: compact ? '68px' : '96px',
          background:
            'radial-gradient(50% 50% at 50% 40%, rgba(40, 32, 20, 0.28), rgba(40, 32, 20, 0.08) 55%, transparent 74%)',
        }}
      />

      {/* 3D Perspective Shelf Stage */}
      <section
        className="absolute inset-x-0 z-10 pointer-events-auto"
        style={{
          top: compact ? '48%' : '41%',
          height: '1px',
          perspective: '1400px',
          perspectiveOrigin: '50% 50%',
        }}
      >
        <div
          ref={stageRef}
          className="absolute left-1/2 top-0 w-0 h-0"
          style={{ transformStyle: 'preserve-3d' }}
        >
          {visibleSlots.map(({ item, realIdx, vIdx }) => (
            <div
              key={`${item.id}-${vIdx}`}
              ref={el => {
                tapeRefs.current[vIdx] = el;
              }}
              onPointerEnter={() => {
                if (!isTouch && !isLite) {
                  animState.current.hoveredV = vIdx;
                  wakeRef.current?.();
                }
              }}
              onClick={() => handleTapeClick(vIdx, realIdx)}
              className="absolute left-0 top-0 w-0 h-0 cursor-pointer"
              style={{ transformStyle: 'preserve-3d', display: 'none' }}
            >
              {/* White Editorial Book Spine (.sp) — no overflow:hidden on the 3D backface element itself */}
              <div
                className="shelf-face shelf-sp absolute"
                style={{
                  backgroundColor: '#FAFAFA',
                  color: '#141414',
                  border: '1px solid rgba(20, 20, 20, 0.22)',
                }}
              >
                <div className="w-full h-full overflow-hidden rounded-[2px] flex flex-col items-center justify-between py-2 px-1">
                  {/* Miniature top cover accent */}
                  <div className="w-full h-[14%] rounded-[2px] overflow-hidden bg-black/10 shrink-0">
                    {item.coverUrl && !failedCovers[item.coverUrl] ? (
                      <img
                        src={item.coverUrl}
                        alt=""
                        className="w-full h-full object-cover"
                        onError={() => {
                          if (item.coverUrl) {
                            setFailedCovers(prev =>
                              prev[item.coverUrl!] ? prev : { ...prev, [item.coverUrl!]: true }
                            );
                          }
                        }}
                      />
                    ) : item.coverGradient ? (
                      <div
                        className="w-full h-full"
                        style={{
                          background: `linear-gradient(135deg, ${item.coverGradient.from}, ${item.coverGradient.to})`,
                        }}
                      />
                    ) : (
                      <div className="w-full h-full bg-rose-500/25" />
                    )}
                  </div>

                  {/* Vertical condensed title */}
                  <div
                    className="flex-1 flex items-center justify-center overflow-hidden py-1"
                    style={{ writingMode: 'vertical-rl' }}
                  >
                    <span
                      className="font-bold text-[10px] tracking-[0.06em] uppercase line-clamp-1 max-h-full"
                      style={{ color: '#141414' }}
                    >
                      {item.title}
                    </span>
                  </div>

                  {/* Bottom format badge */}
                  <div className="w-full flex flex-col items-center gap-0.5 shrink-0">
                    <span
                      className="text-[7px] font-bold tracking-widest uppercase"
                      style={{ color: 'rgba(20, 20, 20, 0.65)' }}
                    >
                      {item.chapterCount ? `${item.chapterCount}C` : `${item.progress}%`}
                    </span>
                    <span
                      className="text-[7px] font-extrabold px-1 py-0.5 border tracking-wider uppercase leading-none"
                      style={{ borderColor: 'rgba(20, 20, 20, 0.38)', color: '#141414' }}
                    >
                      {item.formatBadge || item.primaryBook?.format || 'LIB'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Front Cover Face (.cv) — inner wrapper prevents Chromium WebView preserve-3d texture culling */}
              <div
                ref={el => {
                  coverFaceRefs.current[vIdx] = el;
                }}
                className="shelf-face shelf-cv absolute border border-white/15"
                style={{
                  backgroundColor: 'var(--sheet)',
                }}
              >
                <div
                  className="w-full h-full overflow-hidden rounded-[2px] relative"
                  style={{ transform: 'translateZ(0.2px)' }}
                >
                  {item.coverUrl && !failedCovers[item.coverUrl] ? (
                    <img
                      src={item.coverUrl}
                      alt={item.title}
                      className="w-full h-full object-cover block"
                      loading="eager"
                      onError={() => {
                        if (item.coverUrl) {
                          setFailedCovers(prev =>
                            prev[item.coverUrl!] ? prev : { ...prev, [item.coverUrl!]: true }
                          );
                        }
                      }}
                    />
                  ) : (
                    <div
                      className="w-full h-full flex flex-col items-center justify-center p-3 text-center text-white"
                      style={
                        item.coverGradient
                          ? {
                              background: `linear-gradient(135deg, ${item.coverGradient.from}, ${item.coverGradient.to})`,
                            }
                          : { backgroundColor: '#1f2937', color: '#f9fafb' }
                      }
                    >
                      <BookOpen className="w-7 h-7 mb-2 opacity-80" />
                      <span className="text-xs font-bold line-clamp-3 leading-tight">{item.title}</span>
                    </div>
                  )}
                  {item.isLockedDownloading && (
                    <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center text-white p-2 text-center pointer-events-none">
                      <Lock className="w-6 h-6 mb-1" />
                      <span className="text-[11px] font-black">{item.progress}%</span>
                      <span className="text-[9px] font-semibold opacity-90">Descargando...</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Book Options Ring Button just above Play Ring (Cover, Synopsis, Details) */}
      {onOpenDetail && activeItem.primaryBook && (
        <button
          ref={optionsRingRef}
          type="button"
          onClick={e => {
            e.stopPropagation();
            if (!activeItem.primaryBook) return;
            onOpenDetail(activeItem.primaryBook, getActiveCoverRect());
          }}
          className="absolute z-20 w-10 h-10 rounded-full flex items-center justify-center cursor-pointer shadow-md transition-colors hover:scale-105"
          style={{
            border: '1.5px solid var(--cobalt)',
            backgroundColor: 'var(--bg-glass)',
            color: 'var(--cobalt)',
          }}
          title={`Opciones de ${activeItem.title} (portada, sinopsis y más)`}
          aria-label={`Opciones de ${activeItem.title}`}
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
      )}

      {/* Play Ring Button on Active Cover Corner */}
      <button
        ref={playRingRef}
        type="button"
        onClick={e => {
          e.stopPropagation();
          triggerPrimaryPlay(activeItem);
        }}
        className="absolute z-20 w-10 h-10 rounded-full flex items-center justify-center cursor-pointer shadow-md transition-colors"
        style={{
          border: '1.5px solid var(--cobalt)',
          backgroundColor: 'var(--bg-glass)',
          color: 'var(--cobalt)',
        }}
        title={
          activeItem.isLockedDownloading
            ? `Descargando (${activeItem.progress}%) — Bloqueado hasta completar`
            : `Abrir ${activeItem.title}`
        }
        aria-label={activeItem.isLockedDownloading ? 'Descarga en curso' : `Leer ${activeItem.title}`}
      >
        {activeItem.isLockedDownloading ? (
          <Lock className="w-3.5 h-3.5" />
        ) : (
          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
        )}
      </button>

      {/* Compact side navigation arrows when caption is handled externally (e.g. Catalog) */}
      {hideCaption && count > 1 && (
        <>
          <button
            type="button"
            onClick={() => {
              animState.current.T -= 1;
              wakeRef.current?.();
            }}
            className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white/80 border border-white/15 flex items-center justify-center cursor-pointer hover:scale-110 active:scale-95 transition-transform shadow-sm"
            style={{ color: 'var(--cobalt)' }}
            title="Obra anterior"
          >
            <svg width="20" height="10" viewBox="0 0 24 12" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M6 1L1 6l5 5M1 6h23" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => {
              animState.current.T += 1;
              wakeRef.current?.();
            }}
            className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white/80 border border-white/15 flex items-center justify-center cursor-pointer hover:scale-110 active:scale-95 transition-transform shadow-sm"
            style={{ color: 'var(--cobalt)' }}
            title="Siguiente obra"
          >
            <svg width="20" height="10" viewBox="0 0 24 12" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M18 1l5 5-5 5M23 6H0" />
            </svg>
          </button>
        </>
      )}

      {/* Caption & Navigation Arrows */}
      {!hideCaption && (
      <div
        className="absolute inset-x-0 z-20 flex flex-col items-center text-center px-4 pointer-events-none"
        style={{ top: '69%' }}
      >
        <div className="relative flex items-center justify-center w-full max-w-[660px]">
          {count > 1 && (
            <button
              type="button"
              onClick={() => {
                animState.current.T -= 1;
                wakeRef.current?.();
              }}
              className="pointer-events-auto absolute left-0 sm:left-2 w-11 h-11 flex items-center justify-center cursor-pointer hover:scale-110 active:scale-95 transition-transform"
              style={{ color: 'var(--cobalt)' }}
              title="Anterior"
            >
              <svg width="24" height="12" viewBox="0 0 24 12" fill="none" stroke="currentColor" strokeWidth="1.4">
                <path d="M6 1L1 6l5 5M1 6h23" />
              </svg>
            </button>
          )}

          <div className="overflow-hidden max-w-[70vw] sm:max-w-[440px]">
            <div ref={titleMaskRef}>
              <h2
                onClick={() => {
                  triggerPrimaryDetail(activeItem, getActiveCoverRect());
                }}
                className="pointer-events-auto cursor-pointer text-[22px] sm:text-[32px] font-bold tracking-[-0.02em] leading-tight line-clamp-1"
                style={{ color: 'var(--cobalt)' }}
              >
                {activeItem.title}
              </h2>
            </div>
          </div>

          {count > 1 && (
            <button
              type="button"
              onClick={() => {
                animState.current.T += 1;
                wakeRef.current?.();
              }}
              className="pointer-events-auto absolute right-0 sm:right-2 w-11 h-11 flex items-center justify-center cursor-pointer hover:scale-110 active:scale-95 transition-transform"
              style={{ color: 'var(--cobalt)' }}
              title="Siguiente"
            >
              <svg width="24" height="12" viewBox="0 0 24 12" fill="none" stroke="currentColor" strokeWidth="1.4">
                <path d="M18 1l5 5-5 5M23 6H0" />
              </svg>
            </button>
          )}
        </div>

        <div className="overflow-hidden mt-1">
          <div ref={subMaskRef} className="flex flex-col items-center gap-1.5">
            <span
              className="editorial-lbl text-[9.5px] tracking-[0.2em] line-clamp-1 max-w-[82vw]"
              style={{ color: 'var(--cobalt)' }}
            >
              {activeItem.subtitle}
            </span>
            <span className="w-4 h-[1px]" style={{ backgroundColor: 'var(--cobalt)' }} />
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <span
                className="text-[10.5px] font-semibold tracking-[0.08em] uppercase"
                style={{ color: 'var(--ink)' }}
              >
                {activeItem.isLockedDownloading
                  ? `🔒 DESCARGANDO ${activeItem.progress}% — BLOQUEADO HASTA 100%`
                  : activeItem.yearOrMeta}
              </span>
              {activeItem.seriesName && onOpenSeries && (
                <button
                  type="button"
                  onClick={() => onOpenSeries(activeItem.seriesName!)}
                  className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider border cursor-pointer hover:opacity-80"
                  style={{ borderColor: 'var(--cobalt)', color: 'var(--cobalt)' }}
                >
                  <Layers className="w-2.5 h-2.5" />
                  <span>Capítulos</span>
                </button>
              )}
              {activeItem.newEpisodesCount && activeItem.newEpisodesCount > 0 && onDownloadNewEpisodes ? (
                <button
                  type="button"
                  onClick={() => onDownloadNewEpisodes(activeItem)}
                  className="pointer-events-auto inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider bg-amber-500 text-white shadow-xs cursor-pointer hover:opacity-90"
                  title="Descargar nuevos episodios disponibles"
                >
                  <Bell className="w-2.5 h-2.5" />
                  <span>{activeItem.newEpisodesCount} nuevos • Descargar</span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Bottom Timeline / Index Ruler Scrubber (sampled ticks for unlimited items + click-anywhere track) */}
      {count > 1 && (
        <div className={`absolute inset-x-4 sm:inset-x-9 z-20 flex flex-col justify-center ${hideCaption ? 'bottom-1 h-7' : 'bottom-3 h-10'}`}>
          <div
            className="relative w-full h-6 flex items-center cursor-pointer"
            onClick={e => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              jumpToIndex(Math.round(ratio * (count - 1)));
            }}
          >
            <div
              className="w-full h-[1px] opacity-75 pointer-events-none"
              style={{ backgroundColor: 'var(--cobalt)' }}
            />
            {(() => {
              const tickStep = count > 30 ? Math.ceil(count / 30) : 1;
              const majorStep = Math.max(1, Math.ceil(count / 8));
              const sampledIndices: number[] = [];
              for (let idx = 0; idx < count; idx += tickStep) {
                sampledIndices.push(idx);
              }
              if (sampledIndices[sampledIndices.length - 1] !== count - 1) {
                sampledIndices.push(count - 1);
              }
              return sampledIndices.map(idx => {
                const it = items[idx];
                const leftPct = (idx / Math.max(1, count - 1)) * 100;
                const isMajor = idx === 0 || idx === count - 1 || idx % majorStep === 0;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      jumpToIndex(idx);
                    }}
                    className="absolute -translate-x-1/2 flex flex-col items-center cursor-pointer py-2 px-1 group"
                    style={{ left: `${leftPct}%` }}
                    title={it.title}
                  >
                    <span
                      className={`w-[1px] transition-opacity ${
                        isMajor ? 'h-3 opacity-75' : 'h-1.5 opacity-35 group-hover:opacity-80'
                      }`}
                      style={{ backgroundColor: 'var(--cobalt)' }}
                    />
                    {!hideCaption && isMajor && (
                      <span
                        className="text-[9px] font-semibold mt-0.5 opacity-80 hidden sm:block"
                        style={{ color: 'var(--cobalt)' }}
                      >
                        {idx + 1}
                      </span>
                    )}
                  </button>
                );
              });
            })()}

            {/* Gliding Dot */}
            <div
              ref={timelineDotRef}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full pointer-events-none shadow-xs"
              style={{ backgroundColor: 'var(--cobalt)', left: '0%' }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
