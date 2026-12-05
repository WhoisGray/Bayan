import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('transcript follows growth until the reader scrolls away, and resumes at the end', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { createTranscriptFollower } = await server.ssrLoadModule('/src/components/transcript-follow.ts')
    let handler
    let end = 500
    const scroller = {
      scrollTop: 0, clientTop: 0, clientHeight: 300,
      getBoundingClientRect: () => ({ top: 0 }),
      addEventListener: (name, callback) => { assert.equal(name, 'scroll'); handler = callback },
      removeEventListener: (name, callback) => { assert.equal(callback, handler); handler = undefined },
    }
    const transcript = { getBoundingClientRect: () => ({ bottom: end - scroller.scrollTop }) }
    const follower = createTranscriptFollower(scroller, transcript)
    follower.update()
    assert.equal(scroller.scrollTop, 200)
    handler() // The scroll caused by the follower is not a user opt-out.
    end = 650
    follower.update()
    assert.equal(scroller.scrollTop, 350)
    handler()
    scroller.scrollTop = 100
    handler()
    end = 900
    follower.update()
    assert.equal(scroller.scrollTop, 100)
    scroller.scrollTop = 600
    handler()
    end = 1000
    follower.update()
    assert.equal(scroller.scrollTop, 700)
    handler()
    scroller.scrollTop = 0
    handler()
    follower.reset()
    follower.update()
    assert.equal(scroller.scrollTop, 700)
    follower.dispose()
    assert.equal(handler, undefined)
  } finally { await server.close() }
})
