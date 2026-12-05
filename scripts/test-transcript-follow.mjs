// Real React transcript in isolated Chromium; synthetic data, no native backend.
// Run from project root: node scripts/test-transcript-follow.mjs (Node 22+, macOS Chrome).
// Checks playback scrolling, manual opt-out and resumed following with synthetic data.
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'

const root = process.cwd(), temp = await mkdtemp(path.join(tmpdir(), 'bayan-follow-'))
let server, chrome, socket
try {
  const entry = path.join(temp, 'fixture.jsx')
  await writeFile(entry, `import React from ${JSON.stringify(path.join(root, 'node_modules/react/index.js'))};
import {createRoot} from ${JSON.stringify(path.join(root, 'node_modules/react-dom/client.js'))};
import TranscriptPanel from ${JSON.stringify(path.join(root, 'apps/desktop/src/components/TranscriptPanel.tsx'))};
import {committed,audio} from ${JSON.stringify(path.join(root, 'apps/desktop/src/store.ts'))};
window.audio=audio;
window.grow = n => {const old=committed.value; committed.value=[...old,...Array.from({length:n},(_,i)=>{const j=old.length+i;return {id:'s'+j,startMs:j*1000,endMs:(j+1)*1000,words:[{id:'w'+j,text:'Synthetic transcript '+j,startMs:j*1000,endMs:(j+1)*1000}]}})]};
createRoot(document.getElementById('root')).render(React.createElement('main',{className:'main'},React.createElement(TranscriptPanel,{emptyText:'empty'})));`)
  await build({configFile:false,root,cacheDir:path.join(temp,'cache'),plugins:[react()],build:{outDir:path.join(temp,'out'),rollupOptions:{input:entry,output:{entryFileNames:'assets/fixture.js'}}},logLevel:'error'})
  await writeFile(path.join(temp,'out/index.html'), '<!doctype html><style>.main{height:300px;overflow:auto;overflow-anchor:none}.seg{height:80px}.panel-head{height:50px}</style><div id="root"></div><script type="module" src="/assets/fixture.js"></script>')
  server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://localhost').pathname;const f=p==='/'?'index.html':p.slice(1);if(!/^(index\.html|assets\/[\w.-]+)$/.test(f))throw Error();res.setHeader('Content-Type',f.endsWith('.js')?'text/javascript':'text/html');res.end(await readFile(path.join(temp,'out',f)))}catch{res.statusCode=404;res.end()}})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new',`--user-data-dir=${path.join(temp,'profile')}`,'--remote-debugging-port=0','--no-first-run','about:blank'],{stdio:'ignore'})
  let port;for(let i=0;i<100;i++){try{port=Number((await readFile(path.join(temp,'profile/DevToolsActivePort'),'utf8')).split('\n')[0]);break}catch{await new Promise(r=>setTimeout(r,100))}}
  assert.ok(port,'Chrome CDP port unavailable')
  const target=await(await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}`,{method:'PUT'})).json()
  socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
  let id=0;const pending=new Map();socket.onmessage=({data})=>{const m=JSON.parse(data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))})
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value}
  const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,50))}throw Error(`timeout: ${expression}`)}
  const frames=()=>evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
  const state=()=>evaluate(`(()=>{const s=document.querySelector('.main'),p=document.querySelector('.transcript-panel');return {top:s.scrollTop,gap:p.getBoundingClientRect().bottom-s.getBoundingClientRect().bottom}})()`)
  await wait('!!document.querySelector(".transcript-panel")');await evaluate('grow(12)');await wait('document.querySelectorAll(".seg").length===12');await frames()
  assert.ok((await state()).gap<=1,'initial growth follows end')
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:100,y:100,deltaX:0,deltaY:-450});await frames()
  const user=await state();assert.ok(user.gap>24,'wheel moves away')
  await evaluate('grow(3)');await wait('document.querySelectorAll(".seg").length===15');await frames();assert.equal((await state()).top,user.top,'growth preserves reader position')
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:100,y:100,deltaX:0,deltaY:4000});await frames();assert.ok((await state()).gap<=1,'wheel returns to end')
  await evaluate('grow(2)');await wait('document.querySelectorAll(".seg").length===17');await frames();assert.ok((await state()).gap<=1,'growth follows after return')
  await evaluate('audio.seconds=30; audio.time=0; audio.playing=true'); await new Promise(r=>setTimeout(r,700)); await frames()
  await evaluate('grow(2)'); await wait('document.querySelectorAll(".seg").length===19'); await frames()
  assert.ok((await state()).gap<=1,'playback scrolling must not disable transcript following')
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:100,y:100,deltaX:0,deltaY:-450}); await frames()
  const duringPlayback=await state(); assert.ok(duringPlayback.gap>24,'manual scroll during playback moves away')
  await evaluate('audio.time=10'); await frames(); await new Promise(r=>setTimeout(r,100)); await frames()
  assert.equal((await state()).top,duringPlayback.top,'playback preserves manual position')
  await evaluate('grow(2)'); await wait('document.querySelectorAll(".seg").length===21'); await frames()
  assert.equal((await state()).top,duringPlayback.top,'growth preserves manual position during playback')
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:100,y:100,deltaX:0,deltaY:4000}); await frames()
  await evaluate('audio.time=2'); await frames(); await new Promise(r=>setTimeout(r,100)); await frames()
  assert.ok((await state()).gap>24,'playback resumes following after manual return to end')
  // Keyboard scrolling uses real CDP input on the focused scroll container.
  await evaluate(`(()=>{const s=document.querySelector('.main');s.tabIndex=0;s.focus({preventScroll:true});s.scrollTop=s.scrollHeight})()`); await frames()
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'PageUp',code:'PageUp',windowsVirtualKeyCode:33}); await send('Input.dispatchKeyEvent',{type:'keyUp',key:'PageUp',code:'PageUp',windowsVirtualKeyCode:33}); await new Promise(r=>setTimeout(r,400)); await frames()
  const keyboard=await state(); assert.ok(keyboard.gap>24,'PageUp scrolls away')
  await evaluate('grow(2)'); await wait('document.querySelectorAll(".seg").length===23'); await frames()
  assert.equal((await state()).top,keyboard.top,'growth preserves keyboard reader position')
  // Resume at the end before testing focus-driven scrolling independently.
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:100,y:100,deltaX:0,deltaY:4000}); await frames()
  assert.ok((await state()).gap<=1,'return to end before focus navigation')
  // Focus navigation can scroll without wheel/key events; this is not a screen-reader test.
  await evaluate(`document.querySelectorAll('.spoken')[1].focus()`); await frames()
  const focused=await state(); assert.ok(focused.gap>24,'focus brings earlier word into view')
  assert.equal(await evaluate(`document.activeElement===document.querySelectorAll('.spoken')[1]`),true,'word retains focus')
  await evaluate('audio.time=15; grow(2)'); await wait('document.querySelectorAll(".seg").length===25'); await frames(); await new Promise(r=>setTimeout(r,100)); await frames()
  assert.equal((await state()).top,focused.top,'playback and growth preserve focus-driven scroll')
  assert.equal(await evaluate(`document.activeElement===document.querySelectorAll('.spoken')[1]`),true,'growth retains accessibility focus')
  console.log('PASS: real React/Chromium growth, wheel, keyboard, focus and playback')
} finally {socket?.close();if(chrome){chrome.kill('SIGTERM');await new Promise(r=>{if(chrome.exitCode!==null||chrome.signalCode!==null)r();else chrome.once('exit',r)})}if(server)await new Promise(r=>server.close(r));await rm(temp,{recursive:true,force:true})}
