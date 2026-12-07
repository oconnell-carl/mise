import type { ReactNode } from 'react';

interface CurvedHeaderProps {
  children: ReactNode;
  className?: string;
}

/**
 * Editorial espresso-ink header shell for mise.
 * Full-bleed with soft bottom curve on mobile, framed card on desktop.
 */
export function CurvedHeader({ children, className = '' }: CurvedHeaderProps) {
  return (
    <section
      className={`-mx-4 -mt-5 rounded-b-[24px] bg-ink px-5 pb-6 pt-5 text-ivory shadow-[var(--shadow-raised)] sm:mx-0 sm:mt-0 sm:rounded-2xl sm:px-6 sm:py-6 ${className}`}
    >
      {children}
    </section>
  );
}
