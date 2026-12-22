import React, { useEffect, useRef, useState } from 'react';
import {
  PIXAR_FRAME_SETS,
  computeScrollProgress,
  computeSubframeBlend,
  formatWebpFrameUrl,
  lerpScrollProgress,
  type PixarFrameSetId,
} from '../utils/scrollFrames';

export interface ScrollyBeatChapter {
  id: string;
  label: string;
  targetPercent: number;
}

interface AppleScrollyCanvasProps {
  frameSet: PixarFrameSetId;
  chapters?: ScrollyBeatChapter[];
  scrimVariant?: 'hero' | 'workspace';
  onProgress?: (progress: number) => void;
  children: React.ReactNode;
}

type DecodedFrame = ImageBitmap | HTMLImageElement;

function isBitmap(source: DecodedFrame): source is ImageBitmap {
  return typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap;
}

function getSourceDimensions(source: DecodedFrame): { width: number; height: number } {
  if (isBitmap(source)) {
    return { width: source.width, height: source.height };
  }
  return { width: source.naturalWidth, height: source.naturalHeight };
}

const StoryChapterRail = React.memo(function StoryChapterRail({
  chapters,
  onJump,
  activeIdxRef,
}: {
  chapters: ScrollyBeatChapter[];
  onJump: (targetPercent: number) => void;
  activeIdxRef: React.MutableRefObject<((idx: number) => void) | null>;
}) {
  const [activeBeatIdx, setActiveBeatIdx] = useState(0);

  useEffect(() => {
    activeIdxRef.current = setActiveBeatIdx;
    return () => {
      activeIdxRef.current = null;
    };
  }, [activeIdxRef]);

  if (chapters.length === 0) return null;

  return (
    <nav
      aria-label="Story scroll navigation"
      className="hidden xl:flex fixed right-3.5 top-1/2 -translate-y-1/2 z-30 flex-col items-end gap-2.5"
    >
      {chapters.map((ch, idx) => {
        const active = idx === activeBeatIdx;
        const numLabel = ch.label.split('·')[0]?.trim() || String(idx + 1).padStart(2, '0');
        return (
          <button
            key={ch.id}
            type="button"
            onClick={() => onJump(ch.targetPercent)}
            aria-label={ch.label}
            data-cursor-label={ch.label}
            className="group relative flex items-center justify-end"
          >
            <span className="pointer-events-none mr-2 px-2.5 py-1 rounded-full sheer-dock text-[11px] font-mono-tabular font-semibold text-[var(--text-ink)] whitespace-nowrap opacity-0 translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all shadow-md">
              {ch.label}
            </span>
            <span
              className={`w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-mono-tabular transition-all ${
                active
                  ? 'bg-[var(--accent-gold)] text-[#2c2119] font-bold shadow-md scale-110'
                  : 'sheer-dock text-[var(--text-ink)] opacity-85 group-hover:opacity-100'
              }`}
            >
              {numLabel}
            </span>
          </button>
        );
      })}
    </nav>
  );
});

export function AppleScrollyCanvas({
  frameSet,
  chapters = [],
  scrimVariant = 'hero',
  onProgress,
  children,
}: AppleScrollyCanvasProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const railUpdateRef = useRef<((idx: number) => void) | null>(null);

  const isMobileViewport = typeof window !== 'undefined' ? window.innerWidth < 768 : false;
  const cfg = PIXAR_FRAME_SETS[frameSet];
  const frameCount = isMobileViewport ? cfg.mobileTotalFrames : cfg.totalFrames;

  const framesRef = useRef<Array<DecodedFrame | null>>(new Array(frameCount).fill(null));
  const targetProgressRef = useRef(0);
  const smoothProgressRef = useRef(0);
  const lastQuantizedRef = useRef(-1);

  // Draw single or blended adjacent frame pair onto GPU canvas replicating CSS object-fit: cover
  const drawCoverSource = (ctx: CanvasRenderingContext2D, cw: number, ch: number, src: DecodedFrame) => {
    const { width: iw, height: ih } = getSourceDimensions(src);
    if (iw === 0 || ih === 0) return;
    const scale = Math.max(cw / iw, ch / ih);
    const drawW = iw * scale;
    const drawH = ih * scale;
    const offsetX = (cw - drawW) * 0.5;
    const offsetY = (ch - drawH) * 0.5;
    ctx.drawImage(src, offsetX, offsetY, drawW, drawH);
  };

  const drawBlendedFrames = (src0: DecodedFrame, src1: DecodedFrame | null, alpha: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = ctxRef.current ?? canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    ctxRef.current = ctx;

    const cw = canvas.width;
    const ch = canvas.height;
    ctx.globalAlpha = 1;
    drawCoverSource(ctx, cw, ch, src0);

    if (src1 && src1 !== src0 && alpha > 0.02 && alpha < 0.99) {
      ctx.globalAlpha = alpha;
      drawCoverSource(ctx, cw, ch, src1);
      ctx.globalAlpha = 1;
    }
  };

  const getNearestLoadedFrame = (idx: number): DecodedFrame | null => {
    const arr = framesRef.current;
    if (arr[idx]) return arr[idx];
    for (let offset = 1; offset < frameCount; offset++) {
      const prev = idx - offset;
      const next = idx + offset;
      if (prev >= 0 && arr[prev]) return arr[prev];
      if (next < frameCount && arr[next]) return arr[next];
    }
    return null;
  };

  // Resize canvas cleanly (capped at 1.5x DPR for locked 60–120fps fluid scrubbing)
  useEffect(() => {
    lastQuantizedRef.current = -1;
    targetProgressRef.current = 0;
    smoothProgressRef.current = 0;

    const resizeCanvas = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
      canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
      ctxRef.current = canvas.getContext('2d', { alpha: false });
      lastQuantizedRef.current = -1;
      const blend = computeSubframeBlend(smoothProgressRef.current, frameCount);
      const src0 = getNearestLoadedFrame(blend.idx0);
      const src1 = framesRef.current[blend.idx1] ?? null;
      if (src0) drawBlendedFrames(src0, src1, blend.alpha);
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas, { passive: true });
    return () => window.removeEventListener('resize', resizeCanvas);
  }, [frameSet, frameCount]);

  // Progressive Priority Preloader + Async ImageBitmap GPU Decode
  useEffect(() => {
    let cancelled = false;
    const oldFrames = framesRef.current;
    oldFrames.forEach((f) => {
      if (f && isBitmap(f)) {
        try {
          f.close();
        } catch {
          // Ignore close errors
        }
      }
    });

    const arr = new Array<DecodedFrame | null>(frameCount).fill(null);
    const loadingStarted = new Array<boolean>(frameCount).fill(false);
    framesRef.current = arr;

    const loadSingle = (idx: number) =>
      new Promise<void>((resolve) => {
        if (cancelled || loadingStarted[idx]) {
          resolve();
          return;
        }
        loadingStarted[idx] = true;
        const img = new Image();
        img.decoding = 'async';
        img.onload = async () => {
          if (cancelled) {
            resolve();
            return;
          }
          try {
            if (typeof img.decode === 'function') {
              await img.decode().catch(() => {});
            }
            if (cancelled) {
              resolve();
              return;
            }
            if (typeof createImageBitmap === 'function') {
              const bitmap = await createImageBitmap(img);
              if (cancelled) {
                bitmap.close();
                resolve();
                return;
              }
              arr[idx] = bitmap;
            } else {
              arr[idx] = img;
            }
          } catch {
            if (!cancelled) arr[idx] = img;
          }

          if (!cancelled && idx === 0 && lastQuantizedRef.current === -1 && arr[0]) {
            drawBlendedFrames(arr[0]!, null, 0);
            lastQuantizedRef.current = 0;
            if (canvasRef.current) {
              canvasRef.current.dataset.frameIndex = '0';
            }
          }
          resolve();
        };
        img.onerror = () => resolve();
        img.src = formatWebpFrameUrl(idx, frameSet, isMobileViewport);
      });

    void loadSingle(0).then(async () => {
      if (cancelled) return;
      const stridePromises: Array<Promise<void>> = [];
      for (let i = 3; i < frameCount; i += 3) {
        stridePromises.push(loadSingle(i));
      }
      await Promise.all(stridePromises);
      if (cancelled) return;

      const BATCH = 10;
      for (let start = 1; start < frameCount; start += BATCH) {
        if (cancelled) return;
        const batch: Array<Promise<void>> = [];
        for (let i = start; i < Math.min(frameCount, start + BATCH); i++) {
          if (!loadingStarted[i]) batch.push(loadSingle(i));
        }
        if (batch.length > 0) await Promise.all(batch);
      }
    });

    return () => {
      cancelled = true;
      framesRef.current.forEach((f) => {
        if (f && isBitmap(f)) {
          try {
            f.close();
          } catch {
            // Ignore close errors
          }
        }
      });
    };
  }, [frameSet, frameCount, isMobileViewport]);

  // Locked 60–120fps rAF Loop — Zero React Re-renders During Scroll (respects prefers-reduced-motion)
  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      const staticFrame = getNearestLoadedFrame(0);
      if (staticFrame) {
        drawBlendedFrames(staticFrame, null, 0);
        lastQuantizedRef.current = 0;
        if (canvasRef.current) canvasRef.current.dataset.frameIndex = '0';
      }
      return;
    }

    let rafId = 0;
    let lastReportedBeat = -1;

    const updateScrollTarget = () => {
      const track = trackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      targetProgressRef.current = computeScrollProgress(rect.top, rect.height, window.innerHeight);
    };

    const tick = () => {
      const nextSmooth = lerpScrollProgress(
        smoothProgressRef.current,
        targetProgressRef.current,
        0.22
      );

      const progressed = Math.abs(nextSmooth - smoothProgressRef.current) > 0.00005;
      smoothProgressRef.current = nextSmooth;

      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${nextSmooth.toFixed(4)})`;
      }

      if (progressed && onProgress) {
        onProgress(nextSmooth);
      }

      if (chapters.length > 0 && railUpdateRef.current) {
        let closestIdx = 0;
        let smallestDist = Infinity;
        for (let i = 0; i < chapters.length; i++) {
          const dist = Math.abs(nextSmooth - chapters[i].targetPercent);
          if (dist < smallestDist) {
            smallestDist = dist;
            closestIdx = i;
          }
        }
        if (closestIdx !== lastReportedBeat) {
          lastReportedBeat = closestIdx;
          railUpdateRef.current(closestIdx);
        }
      }

      const blend = computeSubframeBlend(nextSmooth, frameCount);
      if (blend.quantizedKey !== lastQuantizedRef.current) {
        const src0 = getNearestLoadedFrame(blend.idx0);
        if (src0) {
          const src1 = framesRef.current[blend.idx1] ?? null;
          drawBlendedFrames(src0, src1, blend.alpha);
          lastQuantizedRef.current = blend.quantizedKey;
          if (canvasRef.current) {
            canvasRef.current.dataset.frameIndex = String(blend.idx0);
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    updateScrollTarget();
    window.addEventListener('scroll', updateScrollTarget, { passive: true });
    window.addEventListener('resize', updateScrollTarget, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', updateScrollTarget);
      window.removeEventListener('resize', updateScrollTarget);
    };
  }, [frameCount, chapters, onProgress]);

  const jumpToBeat = (targetPercent: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const absoluteTop = window.scrollY + rect.top;
    const scrollable = Math.max(0, rect.height - window.innerHeight);
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: Math.round(absoluteTop + scrollable * targetPercent),
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  };

  return (
    <div ref={trackRef} className="relative w-full">
      {/* Top Chromatic GPU-Transform Progress Thread */}
      <div
        aria-hidden="true"
        className="fixed top-0 left-0 right-0 h-[3px] z-50 pointer-events-none"
      >
        <div
          ref={progressBarRef}
          className="h-full w-full origin-left bg-gradient-to-r from-[#ffca5c] via-[#5ce1e6] to-[#ff8fa3] will-change-transform"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>

      {/* Full-Viewport Sticky Apple-Style WebP Canvas Stage */}
      <div className="sticky top-0 w-full h-[100dvh] overflow-hidden pointer-events-none z-0">
        <canvas
          ref={canvasRef}
          data-testid={`apple-scroll-canvas-${frameSet}`}
          data-frame-index="0"
          data-total-frames={frameCount}
          className="absolute inset-0 w-full h-full block"
        />
        {/* Feather-light edge scrim keeps Pixar scenes clearly visible while ensuring readable foreground text */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: scrimVariant === 'workspace' ? 'var(--scrim-workspace)' : 'var(--scrim-edge)' }}
        />
      </div>

      <StoryChapterRail chapters={chapters} onJump={jumpToBeat} activeIdxRef={railUpdateRef} />

      {/* Layered Flowing Page Beats Overlapping Full-Screen Pixar Canvas */}
      <div className="relative z-10 -mt-[100dvh]">{children}</div>
    </div>
  );
}
