// Isolated synthetic Editor benchmark; Node 22+ and macOS Google Chrome required.
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'

const root = process.cwd()
const sizes = process.argv.slice(2).map(Number)
assert.ok(sizes.length && sizes.every(n => Number.isInteger(n) && n > 0 && n <= 10000), 'Pass sizes from 1 to 10000; larger cases require separate safety review')
const temp = await mkdtemp(path.join(tmpdir(), 'bayan-editor-perf-'))
let server, chrome, socket
try {
  const entry = path.join(temp, 'fixture.jsx')
  await writeFile(entry, `import React from ${JSON.stringify(path.join(root,'node_modules/react/index.js'))};
import {createRoot} from ${JSON.stringify(path.join(root,'node_modules/react-dom/client.js'))};
import Editor from ${JSON.stringify(path.join(root,'apps/desktop/src/views/EditorView.tsx'))};
import {committed,settings,applySettings} from ${JSON.stringify(path.join(root,'apps/desktop/src/store.ts'))};
settings.locale='en'; applySettings();
const n=Number(new URLSearchParams(location.search).get('n'));
committed.value=Array.from({length:n},(_,i)=>({id:'s'+i,startMs:i*1000,endMs:(i+1)*1000,words:[{id:'w'+i,text:i%2?'ordinary synthetic text':'سلام synthetic text',startMs:i*1000,endMs:(i+1)*1000}]}));
createRoot(document.getElementById('root')).render(React.createElement(Editor));`)
  await build({configFile:false,root,cacheDir:path.join(temp,'cache'),plugins:[react()],build:{outDir:path.join(temp,'out'),rollupOptions:{input:entry,output:{entryFileNames:'assets/fixture.js'}}},logLevel:'error'})
  await writeFile(path.join(temp,'out/index.html'), '<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/assets/fixture.js"></script>')
  server=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost');const f=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^(index\.html|assets\/[\w.-]+)$/.test(f))throw Error('invalid path');const b=await readFile(path.join(temp,'out',f));res.setHeader('Content-Type',f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':'text/html');res.end(b)}catch{res.statusCode=404;res.end()}})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const url=`http://127.0.0.1:${server.address().port}/`
  chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new',`--user-data-dir=${path.join(temp,'profile')}`,'--remote-debugging-port=0','--no-first-run','about:blank'],{stdio:'ignore'})
  let port;for(let i=0;i<100;i++){try{port=Number((await readFile(path.join(temp,'profile/DevToolsActivePort'),'utf8')).split('\n')[0]);break}catch{await new Promise(r=>setTimeout(r,100))}}
  assert.ok(port,'Chrome CDP port unavailable')
  const target=await(await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`,{method:'PUT'})).json()
  socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
  let id=0;const pending=new Map();socket.onmessage=({data})=>{const m=JSON.parse(data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))})
  const evaluate=async(expression,awaitPromise=false)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value}
  const wait=async expression=>{for(let i=0;i<300;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,100))}throw Error(`timeout: ${expression}`)}
  for(const n of sizes){
    await send('Page.navigate',{url:url+'?n='+n});await wait(`document.querySelectorAll('.segments.editor article').length===${n}`)
    await evaluate(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`,true)
    const results={match:[],missing:[]}
    for(let i=0;i<24;i++){
      const kind=i%2?'missing':'match', query=kind==='match'?'سلام':'absentzz', expected=kind==='match'?`${Math.ceil(n/2).toLocaleString('en-US')} matching segments`:'No matching segments'
      await evaluate(`(()=>{const input=document.querySelector('#editor-search'),status=document.querySelector('.editor-search [role=status]'); input.focus();input.select();window.__measurement=null;input.addEventListener('input',()=>{const start=performance.now();const observer=new MutationObserver(()=>{if(status.textContent.includes(${JSON.stringify(expected)})){observer.disconnect();const dom=performance.now()-start;requestAnimationFrame(()=>requestAnimationFrame(()=>{window.__measurement={dom,frame:performance.now()-start,status:status.textContent}}))}});observer.observe(status,{childList:true,subtree:true,characterData:true})},{once:true})})()`)
      await send('Input.insertText',{text:query});await wait('window.__measurement !== null')
      const sample=await evaluate('window.__measurement');assert.ok(sample.status.includes(expected),JSON.stringify(sample));if(i>=4)results[kind].push(sample)
    }
    for(const [kind,samples] of Object.entries(results)){const sorted=key=>samples.map(s=>s[key]).sort((a,b)=>a-b);const d=sorted('dom'),f=sorted('frame');console.log(JSON.stringify({segments:n,kind,samples:samples.length,domMedian:d[Math.floor(d.length/2)],domP95:d[Math.ceil(d.length*.95)-1],frameMedian:f[Math.floor(f.length/2)],frameP95:f[Math.ceil(f.length*.95)-1],status:samples[0].status}))}
  }
} finally {
  socket?.close();if(chrome){chrome.kill('SIGTERM');await new Promise(r=>{if(chrome.exitCode!==null||chrome.signalCode!==null)r();else chrome.once('exit',r)})}if(server)await new Promise(r=>server.close(r));await rm(temp,{recursive:true,force:true})
}
