import React, { useEffect, useRef, useState } from 'react';

export function AnimatedCursor() {
  const [enabled, setEnabled] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hoverMode, setHoverMode] = useState<'default' | 'interactive' | 'orb'>('default');
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const [pressed, setPressed] = useState(false);

  const ringRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLDivElement | null>(null);
  const targetPos = useRef({ x: -120, y: -120 });
  const ringPos = useRef({ x: -120, y: -120 });
  const visibleRef = useRef(false);

  useEffect(() => {
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncPreference = () => {
      setEnabled(finePointer.matches && !reducedMotion.matches);
    };
    syncPreference();
    finePointer.addEventListener('change', syncPreference);
    reducedMotion.addEventListener('change', syncPreference);
    return () => {
      finePointer.removeEventListener('change', syncPreference);
      reducedMotion.removeEventListener('change', syncPreference);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let rafId = 0;

    const updateHoverTarget = (el: Element | null) => {
      const orbTarget = el?.closest('[data-cursor="orb"]');
      const interactiveTarget = el?.closest('button, a, select, input, textarea, [role="button"], [data-cursor]');
      const explicitLabel = interactiveTarget?.getAttribute('data-cursor-label') || null;

      if (orbTarget) {
        setHoverMode('orb');
        setHoverLabel(explicitLabel || 'Explore');
      } else if (interactiveTarget) {
        setHoverMode('interactive');
        setHoverLabel(explicitLabel);
      } else {
        setHoverMode('default');
        setHoverLabel(null);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      targetPos.current.x = e.clientX;
      targetPos.current.y = e.clientY;
      if (!visibleRef.current) {
        ringPos.current.x = e.clientX;
        ringPos.current.y = e.clientY;
        visibleRef.current = true;
        setVisible(true);
      }
      updateHoverTarget(e.target instanceof Element ? e.target : null);
    };

    const refreshTargetUnderPointer = () => {
      if (!visibleRef.current) return;
      const el = document.elementFromPoint(targetPos.current.x, targetPos.current.y);
      updateHoverTarget(el);
    };

    const handlePointerLeave = () => {
      visibleRef.current = false;
      setVisible(false);
    };

    const handlePointerDown = () => setPressed(true);
    const handlePointerUp = () => {
      setPressed(false);
      window.setTimeout(refreshTargetUnderPointer, 60);
    };

    const tick = () => {
      ringPos.current.x += (targetPos.current.x - ringPos.current.x) * 0.2;
      ringPos.current.y += (targetPos.current.y - ringPos.current.y) * 0.2;

      if (ringRef.current) {
        ringRef.current.style.transform = `translate3d(${ringPos.current.x}px, ${ringPos.current.y}px, 0)`;
      }
      if (dotRef.current) {
        dotRef.current.style.transform = `translate3d(${targetPos.current.x}px, ${targetPos.current.y}px, 0)`;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('scroll', refreshTargetUnderPointer, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('scroll', refreshTargetUnderPointer);
    };
  }, [enabled]);

  if (!enabled) return null;

  const ringSize = hoverMode === 'orb' ? 68 : hoverMode === 'interactive' ? 44 : 28;
  const scaleFactor = pressed ? 0.84 : 1;

  return (
    <div
      data-testid="animated-cursor"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[95] overflow-hidden"
      style={{ opacity: visible ? 1 : 0, transition: 'opacity 180ms ease' }}
    >
      <div
        ref={ringRef}
        className="fixed top-0 left-0 will-change-transform"
        style={{ marginLeft: -(ringSize / 2), marginTop: -(ringSize / 2) }}
      >
        <div
          className="rounded-full flex items-center justify-center transition-all duration-200 ease-out"
          style={{
            width: ringSize,
            height: ringSize,
            transform: `scale(${scaleFactor})`,
            border:
              hoverMode === 'orb'
                ? '2px solid rgba(234, 140, 21, 0.95)'
                : hoverMode === 'interactive'
                  ? '1.75px solid rgba(2, 132, 199, 0.9)'
                  : '1.5px solid rgba(255, 190, 59, 0.72)',
            backgroundColor:
              hoverMode === 'orb'
                ? 'rgba(255, 202, 92, 0.28)'
                : hoverMode === 'interactive'
                  ? 'rgba(92, 225, 230, 0.16)'
                  : 'transparent',
            backdropFilter: hoverMode !== 'default' ? 'blur(4px)' : undefined,
            boxShadow:
              hoverMode !== 'default'
                ? '0 4px 18px rgba(44, 33, 25, 0.22)'
                : '0 0 10px rgba(255, 190, 59, 0.18)',
          }}
        >
          {hoverLabel && (
            <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-widest text-[var(--text-ink)] drop-shadow-xs">
              {hoverLabel}
            </span>
          )}
        </div>
      </div>

      <div
        ref={dotRef}
        className="fixed top-0 left-0 will-change-transform"
        style={{ marginLeft: -3.5, marginTop: -3.5 }}
      >
        <div
          className="w-[7px] h-[7px] rounded-full transition-transform duration-150"
          style={{
            backgroundColor: hoverMode === 'interactive' ? '#0284c7' : '#f59e0b',
            boxShadow: '0 0 0 1.5px rgba(255,255,255,0.65)',
            transform: `scale(${pressed ? 1.5 : 1})`,
          }}
        />
      </div>
    </div>
  );
}
