/** Have a gain go `from` one level `to` another over `seconds`, whatever it was up to. */
export function slide ({ gain, context }: GainNode, from: number, to: number, seconds: number): void {
  const now = context.currentTime

  gain.cancelScheduledValues(now)
  gain.setValueAtTime(from, now)
  if (seconds > 0)
    gain.linearRampToValueAtTime(to, now + seconds)
}
