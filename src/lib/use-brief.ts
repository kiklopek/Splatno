import { useCallback, useEffect, useRef, useState } from "react";

/** A value that clears itself: marks what has just succeeded while its
    confirmation animation plays. It never carries the result itself. */
export function useBrief<T>() {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((next: T, ms: number) => {
    clearTimeout(timer.current);
    setValue(next);
    timer.current = setTimeout(() => setValue(null), ms);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [value, show] as const;
}

/** Puts a row that was just removed back at its place until it has animated away. */
export function withLeaving<T>(rows: T[], leaving: { row: T; index: number } | null, id: (row: T) => string) {
  if (!leaving) return rows;
  const rest = rows.filter((row) => id(row) !== id(leaving.row));
  return [...rest.slice(0, leaving.index), leaving.row, ...rest.slice(leaving.index)];
}
