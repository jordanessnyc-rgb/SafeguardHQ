/**
 * Opt-in page timings (`?timing=1`): which step of a page is slow on the live site, shown on the page so
 * a team member can screenshot it. Off by default; when off, `step` just runs the work.
 */
export type Stopwatch = {
  on: boolean;
  step<T>(label: string, work: () => Promise<T>): Promise<T>;
  laps: { label: string; ms: number }[];
};

export function stopwatch(on: boolean): Stopwatch {
  const laps: { label: string; ms: number }[] = [];
  return {
    on,
    laps,
    async step(label, work) {
      if (!on) return work();
      const start = performance.now();
      try {
        return await work();
      } finally {
        laps.push({ label, ms: Math.round(performance.now() - start) });
      }
    },
  };
}
