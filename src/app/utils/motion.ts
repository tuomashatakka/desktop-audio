/** Whether the user has asked their system for less movement. */
export function prefersReducedMotion (): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}
