import { useEffect, type RefObject } from 'react';

export interface DismissableLayer {
  ref: RefObject<HTMLElement | null>;
  open: boolean;
  onDismiss: () => void;
}

export function useDismissableLayers(layers: DismissableLayer[]): void {
  const anyOpen = layers.some((layer) => layer.open);

  useEffect(() => {
    if (!anyOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      for (const layer of layers) {
        if (layer.open && layer.ref.current && !layer.ref.current.contains(target)) {
          layer.onDismiss();
        }
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      for (const layer of layers) {
        if (layer.open) {
          layer.onDismiss();
        }
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [anyOpen, layers]);
}
