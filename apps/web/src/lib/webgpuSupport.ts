/** WebGPU capability probe — kept tiny so UI code never pulls the ORT loader. */
export function hasWebGpu(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as unknown as { gpu?: unknown };
  return Boolean(nav.gpu);
}
