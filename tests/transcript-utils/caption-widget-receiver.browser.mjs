// Actual CaptionWidget in isolated Chromium, with mocked Tauri IPC; requires macOS Chrome and Node 22+.
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'

const root = process.cwd(), temp = await mkdtemp(path.join(tmpdir(), 'bayan-caption-receiver-'))
let server, chrome, socket
try {
  const entry = path.join(temp, 'fixture.jsx')
  await writeFile(entry, `import React from ${JSON.stringify(path.join(root, 'node_modules/react/index.js'))};
import {createRoot} from ${JSON.stringify(path.join(root, 'node_modules/react-dom/client.js'))};
import Widget from ${JSON.stringify(path.join(root, 'apps/desktop/src/views/CaptionWidget.tsx'))};
import Panel from ${JSON.stringify(path.join(root, 'apps/desktop/src/components/TranscriptPanel.tsx'))};
import {handleEvent, status} from ${JSON.stringify(path.join(root, 'apps/desktop/src/store.ts'))};
import ${JSON.stringify(path.join(root, 'apps/desktop/src/style.css'))};
window.mountPanel=()=>{createRoot(document.querySelector('.main')).render(React.createElement(Panel,{emptyText:''}));status.value={state:'recording'}};
window.speech=(type,words)=>{const timed=words.map((text,i)=>({text,start:i,end:i+1,join:false}));handleEvent(type==='partial'?{type,open:timed,tail:[]}:{type,words:timed})};
window.fixture={channels:[],calls:[],pending:[], root:null};
window.mount=()=>{window.fixture.root=createRoot(document.getElementById('root'));window.fixture.root.render(React.createElement(Widget))};
window.unmount=()=>window.fixture.root.unmount(); window.mount();`)
  const mock = { name: 'caption-tauri-mock', enforce: 'pre', resolveId(id) { if (id === '@tauri-apps/api/core') return '\0mock-core'; if (id === '@tauri-apps/api/window') return '\0mock-window' }, load(id) {
    if (id === '\0mock-core') return `export class Channel { constructor(){window.fixture.channels.push(this)} } export const isTauri=()=>true; export function invoke(name,args){window.fixture.calls.push({name,id:args?.id}); if(name==='caption_register') return new Promise((resolve,reject)=>window.fixture.pending.push({resolve,reject})); return Promise.resolve()}`
    if (id === '\0mock-window') return `export const getCurrentWindow=()=>({close:()=>Promise.resolve()})`
  } }
  await build({ configFile:false, root, cacheDir:path.join(temp,'cache'), plugins:[mock,react()], build:{outDir:path.join(temp,'out'),rollupOptions:{input:entry,output:{entryFileNames:'assets/fixture.js',assetFileNames:asset=>asset.names.some(name=>name.endsWith('.css'))?'assets/style.css':'assets/[name][extname]'}}}, logLevel:'error' })
  await writeFile(path.join(temp,'out/index.html'), '<!doctype html><link rel="stylesheet" href="/assets/style.css"><div id="root"></div><div class="main"></div><script type="module" src="/assets/fixture.js"></script>')
  server = createServer(async (req,res) => { try { const file = new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html'; if (!/^(index\.html|assets\/[\w.-]+)$/.test(file)) throw Error('invalid path'); res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'); res.end(await readFile(path.join(temp,'out',file))) } catch { res.statusCode=404; res.end() } })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new',`--user-data-dir=${path.join(temp,'profile')}`,'--remote-debugging-port=0','--no-first-run','about:blank'],{stdio:'ignore'})
  let port
  for(let i=0;i<100;i++){try {port=Number((await readFile(path.join(temp,'profile/DevToolsActivePort'),'utf8')).split('\n')[0]);break} catch {await new Promise(r=>setTimeout(r,100))}}
  assert.ok(port,'Chrome CDP port unavailable')
  const url=`http://127.0.0.1:${server.address().port}/`, target=await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`,{method:'PUT'})).json()
  socket=new WebSocket(target.webSocketDebuggerUrl); await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
  let id=0; const pending=new Map(); socket.onmessage=({data})=>{const m=JSON.parse(data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))})
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value}
  const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,50))}throw Error(`timeout: ${expression}`)}
  await wait('window.fixture?.pending.length === 1')
  const deliver = async (channel, epoch, revision, text, extra={}) => evaluate(`window.fixture.channels[${channel}].onmessage(${JSON.stringify({type:'snapshot',epoch,revision,snapshot:{text,committed:'',speechLanguage:'auto',target:'original',status:{state:'recording'},locale:'en',font:'vazirmatn',...extra}})})`)
  const body = () => evaluate(`document.querySelector('.caption-body').textContent`)
  await evaluate('window.fixture.pending[0].resolve()')
  await deliver(0,1,2,'new'); await wait(`document.querySelector('.caption-body').textContent === 'new'`)
  await deliver(0,1,1,'old'); await deliver(0,1,2,'duplicate'); await deliver(0,99,0,'invalid',{font:'bad'}); await deliver(0,2,0,'next epoch')
  await wait(`document.querySelector('.caption-body').textContent === 'next epoch'`)
  await deliver(0,1,999,'old epoch'); assert.equal(await body(),'next epoch')
  await deliver(0,2,1,'می‌روم')
  await wait("document.querySelector('.caption-body span')?.textContent === 'می‌روم'")
  await evaluate("void (window.firstCaption = document.querySelector('.caption-body span'))")
  await deliver(0,2,2,'می‌روم  خانه')
  await wait("document.querySelector('.caption-body p').textContent === 'می‌روم  خانه'")
  assert.ok(await evaluate("window.firstCaption === document.querySelector('.caption-body span')"))
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
  assert.equal(await evaluate("getComputedStyle(window.firstCaption).animationName"),'word-arrival')
  await evaluate('window.mountPanel()')
  await wait("!!document.querySelector('.transcript-panel')")
  await evaluate("window.speech('partial',['سلام'])")
  await wait("!!document.querySelector('.seg-text [data-word-arrival]')")
  await evaluate("void (window.firstWord = document.querySelector('.seg-text span'))")
  await evaluate("window.speech('partial',['سلام','دنیا'])")
  await wait("document.querySelector('.seg-text').textContent === 'سلام دنیا'")
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.seg-text span:last-child')).animationName"), 'word-arrival')
  await evaluate("window.speech('commit',['سلام','دنیا'])")
  await wait("!!document.querySelector('.seg:not(.partial)')")
  assert.ok(await evaluate("window.firstWord === document.querySelector('.seg-text span')"))
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  for (const selector of ['.caption-body span', '.seg-text span']) {
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('${selector}')).animationName`), 'none')
  }
  await evaluate('window.unmount(); window.mount()'); await wait('window.fixture.pending.length === 2')
  assert.deepEqual(await evaluate('window.fixture.calls.map(x=>x.name)'),['caption_register','caption_unregister','caption_register'])
  await deliver(0,999,999,'after close'); await deliver(1,1,0,'replacement'); await wait(`document.querySelector('.caption-body').textContent === 'replacement'`)
  await evaluate('window.unmount()'); await deliver(1,2,0,'late pending'); await evaluate('window.fixture.pending[1].resolve()'); await wait(`window.fixture.calls.filter(x=>x.name==='caption_unregister').length===2`)
  let calls=await evaluate('window.fixture.calls'); assert.equal(calls[0].id,calls[1].id); assert.equal(calls[2].id,calls[3].id); assert.notEqual(calls[0].id,calls[2].id)
  await evaluate('window.mount()'); await wait('window.fixture.pending.length === 3')
  await evaluate('window.unmount(); window.mount()'); await wait('window.fixture.channels.length === 4')
  assert.equal(await evaluate('window.fixture.pending.length'),3, 'replacement waits for pending registration and cleanup')
  await deliver(2,4,0,'closed pending'); await deliver(3,1,0,'new receiver')
  await wait(`document.querySelector('.caption-body').textContent === 'new receiver'`)
  await evaluate('window.fixture.pending[2].resolve()'); await wait('window.fixture.pending.length === 4')
  calls=await evaluate('window.fixture.calls'); assert.deepEqual(calls.slice(4).map(x=>x.name),['caption_register','caption_unregister','caption_register']); assert.equal(calls[4].id,calls[5].id)
  await evaluate('window.fixture.pending[3].resolve(); window.unmount()'); await wait(`window.fixture.calls.filter(x=>x.name==='caption_unregister').length===4`)
  console.log('PASS: real CaptionWidget mocked channel ordering, invalid drop, replacement and pending registration cleanup')
} finally {
  socket?.close(); if(chrome){chrome.kill('SIGTERM'); await new Promise(resolve=>{if(chrome.exitCode!==null||chrome.signalCode!==null)resolve();else chrome.once('exit',resolve)})} if(server)await new Promise(resolve=>server.close(resolve)); await rm(temp,{recursive:true,force:true})
}
