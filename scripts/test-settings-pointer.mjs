// Real Chromium pointer events via DevTools Protocol (Node 22+).
// In separate terminals, start an isolated Vite instance and a dedicated Chrome:
// node --input-type=module -e 'import {createServer} from "vite"; const s=await createServer({configFile:"apps/desktop/vite.config.ts",cacheDir:"/tmp/sttban-pointer-vite",server:{host:"127.0.0.1",port:4179,strictPort:true}}); await s.listen()'
// "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir=/tmp/sttban-pointer-chrome --remote-debugging-port=9228 about:blank
// Then run: node scripts/test-settings-pointer.mjs
// Stop only the two processes you started. PREVIEW_URL and CDP_URL override defaults.
// REQUIRED: use a fresh temporary browser profile. This test overwrites the
// sttban.settings.v1 localStorage entry for the preview origin. Never use a
// real profile or a browser whose data must be preserved.
import assert from 'node:assert/strict'

const preview = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4179/'
const cdp = process.env.CDP_URL ?? 'http://127.0.0.1:9228'
const target = await (await fetch(`${cdp}/json/new?${encodeURIComponent(preview)}`, { method: 'PUT' })).json()
const socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
let id = 0
const pending = new Map()
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data)
  const call = pending.get(message.id)
  if (!call) return
  pending.delete(message.id)
  if (message.error) call.reject(new Error(JSON.stringify(message.error)))
  else call.resolve(message.result)
}
function send(method, params = {}) {
  return new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params })) })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
  return result.result.value
}
async function waitFor(expression) {
  for (let i = 0; i < 100; i++) {
    if (await evaluate(expression)) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out: ${expression}`)
}
async function click(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y })
}
try {
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor('!!document.querySelector("nav button.utility")')
  for (const locale of ['en', 'fa']) {
    await evaluate(`localStorage.setItem('sttban.settings.v1', JSON.stringify({locale:'${locale}',fontSize:18}))`)
    await send('Page.navigate', { url: preview + '?locale-test=' + locale })
    await waitFor(`document.documentElement.lang === '${locale}' && !!document.querySelector('nav button.utility')`)
    await waitFor('document.querySelector(".studio-wave")?.naturalWidth > 0')
    // Sample the composited image: Glisse's source reader ignores CSS mirroring.
    assert.deepEqual(await evaluate(`(() => {
      const wave = document.querySelector('.studio-wave')
      return [wave.hasAttribute('data-glisse-backdrop'), new DOMMatrix(getComputedStyle(wave).transform).a]
    })()`), [false, locale === 'fa' ? -1 : 1])
    // Visit each view at compact and desktop widths, including lazy-loaded views.
    for (const width of [390, 680, 1100]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
      for (const [i, marker] of ['.studio-wave', '.live-desk', '.file-picker', '.empty .controls', '.setting-segments', '.facts'].entries()) {
        await evaluate(`document.querySelectorAll('nav button')[${i}].click()`)
        await waitFor(`!!document.querySelector('${marker}')?.getClientRects().length`)
        await evaluate('document.fonts.ready.then(() => true)')
        assert.ok(await evaluate(`document.querySelector('.main').scrollWidth <= document.querySelector('.main').clientWidth + 1`), `${locale} ${width}px ${marker} overflows`)
        if (marker === '.file-picker') {
          await evaluate(`document.getElementById('file-language').focus()`)
          const key = key => send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key })
          await key('Enter')
          await waitFor(`document.querySelectorAll('[role=option]').length === 3`)
          assert.equal(await evaluate(`getComputedStyle(document.querySelector('[role=listbox]')).direction`), locale === 'fa' ? 'rtl' : 'ltr')
          const previous = await evaluate(`document.getElementById('file-language').value`)
          await key('ArrowDown')
          await key(' ')
          await waitFor(`document.getElementById('file-language').getAttribute('aria-expanded') === 'false'`)
          assert.notEqual(await evaluate(`document.getElementById('file-language').value`), previous)
        }
      }
    }
    const nav = await evaluate(`(() => { const r=document.querySelector('nav button.utility').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2} })()`)
    await click(nav.x, nav.y)
    await waitFor('!!document.querySelector(".range input[type=range]")')
    await evaluate(`document.querySelector('.range input').scrollIntoView({block:'center'})`)
    const rect = await evaluate(`(() => { const r=document.querySelector('.range input').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height} })()`)
    const read = () => evaluate(`(() => {const e=document.querySelector('.range input'); const p=document.querySelector('.preview'); return {value:Number(e.value), label:document.querySelector('.range .mono').textContent, font:getComputedStyle(p).fontSize, direction:getComputedStyle(e).direction, saved:JSON.parse(localStorage.getItem('sttban.settings.v1')).fontSize} })()`)
    await click(rect.x + 2, rect.y + rect.h / 2)
    await waitFor(`document.querySelector('.range input').value === '14'`)
    const left = await read()
    await click(rect.x + rect.w - 2, rect.y + rect.h / 2)
    await waitFor(`document.querySelector('.range input').value === '32'`)
    const right = await read()
    assert.deepEqual(left, { value: 14, label: '14px', font: '14px', direction: 'ltr', saved: 14 })
    assert.deepEqual(right, { value: 32, label: '32px', font: '32px', direction: 'ltr', saved: 32 })
    // Drag the native thumb from its maximum to its minimum.
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w - 8, y: rect.y + rect.h / 2 })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: rect.x + rect.w - 8, y: rect.y + rect.h / 2 })
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: rect.x + 2, y: rect.y + rect.h / 2 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: rect.x + 2, y: rect.y + rect.h / 2 })
    await waitFor(`document.querySelector('.range input').value === '14'`)
    console.log(`${locale}: left=${left.value}px right=${right.value}px drag→14px; preview and persistence agree`)
    // Pointer-select the opposite glass option and check persisted value.
    const glassIndex = locale === 'fa' ? 0 : 1
    const glassButton = `document.querySelectorAll('.setting-segments')[1].querySelectorAll('[role=radio]')[${glassIndex}]`
    await evaluate(`${glassButton}.scrollIntoView({block:'center'})`)
    const point = await evaluate(`(() => {const r=${glassButton}.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await click(point.x,point.y)
    await waitFor(`${glassButton}.getAttribute('aria-checked') === 'true'`)
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('sttban.settings.v1')).glassMode`),'clear')
    await waitFor(`Array.from(document.querySelectorAll('.setting-segments')).every(group => {
      const selected = group.querySelector('[aria-checked=true]').getBoundingClientRect()
      const thumb = group.querySelector('.lg-segmented-thumb').getBoundingClientRect()
      return Math.abs(selected.x + selected.width / 2 - thumb.x - thumb.width / 2) < 1
        && Math.abs(selected.width * 2 - group.getBoundingClientRect().width) < 1
    })`)
    // Keyboard arrow changes the selected radio; focus remains on the selected choice.
    await evaluate(`${glassButton}.focus()`)
    const key = locale === 'fa' ? 'ArrowRight' : 'ArrowLeft'
    await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code:key,windowsVirtualKeyCode:locale === 'fa' ? 39 : 37})
    await send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:locale === 'fa' ? 39 : 37})
    await waitFor(`JSON.parse(localStorage.getItem('sttban.settings.v1')).glassMode === 'regular'`)
    assert.equal(await evaluate(`document.activeElement.getAttribute('aria-checked')`),'true')
    for (const [index,setting] of [[0,'normalizationEnabled'],[1,'dictionaryEnabled']]) {
      const el = `document.querySelectorAll('[role=switch]')[${index}]`
      await evaluate(`${el}.scrollIntoView({block:'center'})`)
      const p = await evaluate(`(() => {const r=${el}.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
      const geometry = () => evaluate(`(() => { const e=${el}, t=e.querySelector('.lg-switch-thumb'), r=e.getBoundingClientRect(), b=t.getBoundingClientRect(); return {width:r.width,height:r.height,thumbWidth:b.width,thumbHeight:b.height,offset:b.left-r.left,direction:getComputedStyle(e).direction} })()`)
      await new Promise(resolve => setTimeout(resolve, 250))
      const on = await geometry()
      assert.ok(Math.abs(on.thumbWidth - 22.1) < 1 && Math.abs(on.thumbHeight - 22.1) < 1, JSON.stringify(on))
      assert.ok(Math.abs(on.width - on.offset - on.thumbWidth - 3) < 1, JSON.stringify(on))
      assert.equal(on.direction, 'ltr')
      await click(p.x,p.y)
      await waitFor(`${el}.getAttribute('aria-checked') === 'false'`)
      await new Promise(resolve => setTimeout(resolve, 250))
      const off = await geometry()
      assert.ok(Math.abs(off.offset - 3) < 1 && Math.abs(off.thumbWidth - 22.1) < 1 && Math.abs(off.thumbHeight - 22.1) < 1, JSON.stringify(off))
      assert.equal(await evaluate(`JSON.parse(localStorage.getItem('sttban.settings.v1')).${setting}`),false)
      await evaluate(`${el}.focus()`)
      await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32})
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32})
      await waitFor(`${el}.getAttribute('aria-checked') === 'true'`)
      assert.equal(await evaluate(`JSON.parse(localStorage.getItem('sttban.settings.v1')).${setting}`),true)
      // Drag from on to off and observe movement before releasing the pointer.
      await new Promise(resolve => setTimeout(resolve, 250))
      const start = await geometry()
      const point = await evaluate(`(() => {const r=${el}.getBoundingClientRect(); return {x:r.right-10,y:r.y+r.height/2}})()`)
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y})
      await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:point.x,y:point.y})
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:point.x-23,y:point.y})
      await new Promise(resolve => setTimeout(resolve, 200))
      const dragged = await geometry()
      assert.ok(dragged.offset < start.offset - 10, JSON.stringify({start,dragged}))
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.x-23,y:point.y})
      await waitFor(`${el}.getAttribute('aria-checked') === 'false'`)
      assert.equal(await evaluate(`JSON.parse(localStorage.getItem('sttban.settings.v1')).${setting}`),false)
    }
    const localeButton = `Array.from(document.querySelectorAll('.setting-segments')[0].querySelectorAll('[role=radio]')).find(e => e.textContent.trim() === ${JSON.stringify(locale === 'fa' ? 'English' : 'فارسی')})`
    await evaluate(`${localeButton}.scrollIntoView({block:'center'})`)
    const lp = await evaluate(`(() => {const r=${localeButton}.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await click(lp.x,lp.y)
    const nextLocale = locale === 'fa' ? 'en' : 'fa'
    await waitFor(`document.documentElement.lang === '${nextLocale}'`)
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('sttban.settings.v1')).locale`),nextLocale)
    console.log(`${locale}: glass pointer/arrow, both switch pointer/Space and locale pointer persisted`)
  }
} finally {
  socket.close()
  await fetch(`${cdp}/json/close/${target.id}`)
}
