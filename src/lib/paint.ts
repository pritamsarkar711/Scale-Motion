/**
 * Yield one paint frame without depending on rAF: background tabs can pause
 * animation frames indefinitely, which must never stall a render pipeline.
 */
export function nextPaint(timeout = 120): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(done, 0));
    } else {
      setTimeout(done, 0);
    }
    setTimeout(done, timeout);
  });
}
