import type { PerformanceMode } from '../types';

let cachedHardwareLite: boolean | null = null;

/**
 * Detects whether the current device is a low-end phone or prefers reduced motion.
 */
export function detectLowEndHardware(): boolean {
  if (cachedHardwareLite !== null) return cachedHardwareLite;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      cachedHardwareLite = true;
      return true;
    }

    const cores = navigator.hardwareConcurrency;
    const mem = (navigator as any).deviceMemory as number | undefined;
    const ua = navigator.userAgent || '';
    const isAndroid = /Android/i.test(ua);
    const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;

    // Low core count (<=4), <=4GB deviceMemory, or Android touch device with <=6 cores
    if (typeof mem === 'number' && mem <= 4) {
      cachedHardwareLite = true;
      return true;
    }
    if (typeof cores === 'number' && (cores <= 4 || (isAndroid && isCoarse && cores <= 6))) {
      cachedHardwareLite = true;
      return true;
    }
  } catch {}

  cachedHardwareLite = false;
  return false;
}

export function isCoarseTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(pointer: coarse)').matches ?? false;
}

/**
 * Resolves and applies the `html.perf-lite` class based on user preference or auto hardware check.
 */
export function applyPerformanceClass(mode: PerformanceMode = 'auto'): boolean {
  const isLite = mode === 'lite' ? true : mode === 'high' ? false : detectLowEndHardware();
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('perf-lite', isLite);
  }
  return isLite;
}

export function isPerfLiteActive(): boolean {
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('perf-lite');
  }
  return detectLowEndHardware();
}

// Apply auto hardware detection immediately on startup before IndexedDB resolves
if (typeof window !== 'undefined') {
  applyPerformanceClass('auto');
}
