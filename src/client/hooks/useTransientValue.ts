import { useCallback, useEffect, useRef, useState } from 'react';

export function useTransientValue<T>(
  idleValue: T,
  durationMs: number
): [T, (nextValue: T) => void] {
  const [value, setValue] = useState<T>(idleValue);
  const timerRef = useRef<number | null>(null);
  const idleRef = useRef<T>(idleValue);
  idleRef.current = idleValue;

  const clearPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const trigger = useCallback(
    (nextValue: T) => {
      clearPending();
      setValue(nextValue);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setValue(idleRef.current);
      }, durationMs);
    },
    [clearPending, durationMs]
  );

  useEffect(() => clearPending, [clearPending]);

  return [value, trigger];
}
