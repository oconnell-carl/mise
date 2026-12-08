import { useEffect } from 'react';

export function useMountTask(task: () => void): void {
  useEffect(() => {
    task();
  }, [task]);
}

export function useSyncValue<T>(value: T | null, onSync: (value: T) => void): void {
  useEffect(() => {
    if (value !== null) {
      onSync(value);
    }
  }, [value, onSync]);
}

export function useWhenTrue(condition: boolean, callback: () => void): void {
  useEffect(() => {
    if (condition) {
      callback();
    }
  }, [condition, callback]);
}
