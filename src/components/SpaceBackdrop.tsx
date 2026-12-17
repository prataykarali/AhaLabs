import React from 'react';

interface SpaceBackdropProps {
  theme: 'dark' | 'light';
}

const STARS = [
  { top: '6%', left: '8%', size: 2.5, delay: '0s' },
  { top: '12%', left: '22%', size: 2, delay: '0.8s' },
  { top: '9%', left: '46%', size: 3, delay: '1.4s' },
  { top: '14%', left: '68%', size: 2, delay: '0.4s' },
  { top: '8%', left: '88%', size: 2.5, delay: '1.9s' },
  { top: '28%', left: '5%', size: 2, delay: '2.1s' },
  { top: '34%', left: '93%', size: 2.5, delay: '1.1s' },
  { top: '56%', left: '12%', size: 2, delay: '0.6s' },
  { top: '64%', left: '84%', size: 3, delay: '1.7s' },
  { top: '79%', left: '24%', size: 2.5, delay: '2.4s' },
  { top: '85%', left: '72%', size: 2, delay: '0.9s' },
];

export function SpaceBackdrop({ theme }: SpaceBackdropProps) {
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden -z-10" aria-hidden="true">
      {theme === 'dark' ? (
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 18% 12%, rgba(92, 225, 230, 0.14), transparent 44%), radial-gradient(circle at 84% 20%, rgba(255, 202, 92, 0.14), transparent 40%), linear-gradient(180deg, #221d3b 0%, #2c244f 58%, #251e42 100%)',
          }}
        />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 18% 12%, rgba(255, 190, 59, 0.18), transparent 46%), radial-gradient(circle at 84% 20%, rgba(255, 143, 163, 0.14), transparent 42%), linear-gradient(180deg, #fff9f0 0%, #ffeed9 60%, #fff6e8 100%)',
          }}
        />
      )}

      {theme === 'dark' &&
        STARS.map((s, idx) => (
          <span
            key={idx}
            className="star-twinkle absolute rounded-full bg-amber-100/80"
            style={{
              top: s.top,
              left: s.left,
              width: s.size,
              height: s.size,
              animationDelay: s.delay,
            }}
          />
        ))}
    </div>
  );
}
