import { useEffect, useState, type ReactNode } from 'react';

/** Narrow-screen drill-down transition: transform/opacity only; prefers-reduced-motion cuts straight in. */
export function SlideIn({ children }: { children: ReactNode }) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);
  return (
    <div className={`transition-[transform,opacity] duration-[220ms] ease-out motion-reduce:transition-none ${entered ? 'translate-x-0 opacity-100' : 'translate-x-5 opacity-0 motion-reduce:translate-x-0 motion-reduce:opacity-100'}`}>
      {children}
    </div>
  );
}
