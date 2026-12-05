// Schedule small PCM buffers on the Web Audio clock so extending a file never replaces its player.
export class PcmPlayer {
  private context?: AudioContext
  private nodes = new Set<AudioBufferSourceNode>()
  private generation = 0
  private timer?: ReturnType<typeof setTimeout>

  constructor(private read: (sample: number) => Promise<ArrayBuffer>,
    private length: () => number, private growing: () => boolean,
    private update: (seconds: number) => void, private ended: (error?: unknown) => void) {}

  stop() {
    this.generation++
    clearTimeout(this.timer)
    for (const node of this.nodes) {
      node.onended = null
      try { node.stop() } catch { /* A source that failed to start cannot be stopped. */ }
      node.disconnect()
    }
    this.nodes.clear()
  }

  async play(position: number, rate: number) {
    this.stop()
    const generation = this.generation
    try {
      const context = this.context ??= new AudioContext()
      await context.resume()
      if (generation !== this.generation) return
      let offset = Math.round(position * 16000)
      let scheduled = context.currentTime
      let origin = scheduled
      const pump = async () => {
        if (generation !== this.generation) return
        try {
          if (scheduled - context.currentTime < 1 && offset < Math.round(this.length() * 16000)) {
            const bytes = await this.read(offset)
            if (generation !== this.generation) return
            const pcm = new Int16Array(bytes)
            if (!pcm.length) throw new Error('Playback buffer unavailable')
            const buffer = context.createBuffer(1, pcm.length, 16000)
            const samples = buffer.getChannelData(0)
            for (let i = 0; i < samples.length; i++) samples[i] = pcm[i] / 32768
            const node = context.createBufferSource()
            node.buffer = buffer
            node.playbackRate.value = rate
            node.connect(context.destination)
            this.nodes.add(node)
            node.onended = () => { this.nodes.delete(node); node.disconnect() }
            const start = Math.max(context.currentTime, scheduled)
            origin += start - scheduled
            node.start(start)
            scheduled = start + buffer.duration / rate
            offset += pcm.length
          }
          this.update(Math.min(offset / 16000, position + (context.currentTime - origin) * rate))
          if (context.currentTime >= scheduled && offset >= Math.round(this.length() * 16000) && !this.growing()) {
            this.ended()
          } else {
            this.timer = setTimeout(() => void pump(), 45)
          }
        } catch (error) {
          if (generation === this.generation) {
            this.stop()
            this.ended(error)
          }
        }
      }
      await pump()
    } catch (error) { if (generation === this.generation) this.ended(error) }
  }
}
