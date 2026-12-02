import { useCallback, useState } from 'react';

/** Only one row may be in the confirming state at a time. */
export function useInlineConfirm() {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const ask = useCallback((id: string) => setPendingId(id), []);
  const cancel = useCallback(() => setPendingId(null), []);
  return { pendingId, ask, cancel };
}
