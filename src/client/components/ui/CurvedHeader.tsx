import type { ReactNode } from 'react';

interface CurvedHeaderProps {
  children: ReactNode;
  className?: string;
}

/**
 * Whipp-inspired deep forest-green curved header shell.
 * Full-bleed with curved bottom corners on mobile, rounded card on desktop.
 */
export function CurvedHeader({ children, className = '' }: CurvedHeaderProps) {
  return (
    <section
      className={`-mx-4 -mt-5 rounded-b-[28px] bg-forest px-5 pb-6 pt-5 text-white shadow-[var(--shadow-card)] sm:mx-0 sm:mt-0 sm:rounded-[28px] sm:px-6 sm:py-6 ${className}`}
    >
      {children}
    </section>
  );
}
