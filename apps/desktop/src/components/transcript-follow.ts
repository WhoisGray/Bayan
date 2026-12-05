// Follow the end of the transcript, but preserve the reader's position when they scroll away.
export function createTranscriptFollower(scroller: HTMLElement, transcript: HTMLElement) {
  let following = true
  let programmaticTop: number | undefined
  const tolerance = 24
  const endPosition = () => scroller.scrollTop + transcript.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top - scroller.clientTop - scroller.clientHeight
  const onScroll = () => {
    if (programmaticTop !== undefined && Math.abs(scroller.scrollTop - programmaticTop) < 1) {
      programmaticTop = undefined
      return
    }
    programmaticTop = undefined
    following = endPosition() - scroller.scrollTop <= tolerance
  }
  scroller.addEventListener('scroll', onScroll, { passive: true })
  return {
    update() {
      if (!following) return
      const target = Math.max(scroller.scrollTop, endPosition())
      if (target <= scroller.scrollTop) return
      scroller.scrollTop = target
      programmaticTop = scroller.scrollTop
    },
    followPlayback(element: HTMLElement) {
      if (!following) return
      const viewport = scroller.getBoundingClientRect()
      const item = element.getBoundingClientRect()
      const top = viewport.top + scroller.clientTop
      const bottom = top + scroller.clientHeight
      const delta = item.top < top ? item.top - top : item.bottom > bottom ? item.bottom - bottom : 0
      if (!delta) return
      scroller.scrollTop += delta
      programmaticTop = scroller.scrollTop
    },
    reset() { following = true },
    dispose() { scroller.removeEventListener('scroll', onScroll) },
  }
}
