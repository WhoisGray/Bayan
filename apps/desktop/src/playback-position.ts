/** Changes at every word start or end, including overlapping word intervals. */
export function wordBoundaryKey(words: readonly { startMs: number; endMs: number }[], timeMs: number): string {
  let started = 0, ended = 0
  for (const word of words) {
    if (word.startMs <= timeMs) started++
    if (word.endMs <= timeMs) ended++
  }
  return `${started}:${ended}`
}
