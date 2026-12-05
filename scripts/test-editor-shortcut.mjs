// Isolated production React fixture and CDP keyboard test. Requires Node 22+ and macOS Chrome.
// Uses a new temporary profile and synthetic transcript; never opens the app or user profile.
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'

const root = process.cwd()
const temp = await mkdtemp(path.join(tmpdir(), 'bayan-shortcut-'))
let server, chrome, socket
try {
  const entry = path.join(temp, 'fixture.jsx')
  await writeFile(entry, `import React from ${JSON.stringify(path.join(root,'node_modules/react/index.js'))};
import {createRoot} from ${JSON.stringify(path.join(root,'node_modules/react-dom/client.js'))};
import Editor from ${JSON.stringify(path.join(root,'apps/desktop/src/views/EditorView.tsx'))};
import {committed,settings,applySettings} from ${JSON.stringify(path.join(root,'apps/desktop/src/store.ts'))};
window.fixtureSettings=settings; settings.locale=new URLSearchParams(location.search).get('locale'); applySettings();
committed.value=[{id:'s1',startMs:0,endMs:1000,words:[{id:'w1',text:'hello',startMs:0,endMs:1000}]}];
createRoot(document.getElementById('root')).render(React.createElement(Editor));`)
  await writeFile(path.join(temp,'index.html'), '<!doctype html><div id="root"></div><script type="module" src="./fixture.jsx"></script>')
  await build({configFile:false,root,cacheDir:path.join(temp,'cache'),plugins:[react()],build:{outDir:path.join(temp,'out'),rollupOptions:{input:entry,output:{entryFileNames:'assets/fixture.js'}}},logLevel:'error'})
  await writeFile(path.join(temp,'out/index.html'), '<!doctype html><div id="root"></div><script type="module" src="/assets/fixture.js"></script>')
  const { readFile } = await import('node:fs/promises')
  server = createServer(async (req,res) => { try { const url = new URL(req.url,'http://localhost'); const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1); if (!/^(index\.html|assets\/[\w.-]+)$/.test(file)) throw Error('invalid path'); const bytes = await readFile(path.join(temp,'out',file)); res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'); res.end(bytes) } catch { res.statusCode=404; res.end() } })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new',`--user-data-dir=${path.join(temp,'profile')}`,'--remote-debugging-port=0','--no-first-run','about:blank'],{stdio:'ignore'})
  let port
  for(let i=0;i<100;i++) { try { port = Number((await readFile(path.join(temp,'profile/DevToolsActivePort'),'utf8')).split('\n')[0]); break } catch { await new Promise(r=>setTimeout(r,100)) } }
  assert.ok(port,'Chrome CDP port unavailable')
  const cdp=`http://127.0.0.1:${port}`
  const target=await (await fetch(`${cdp}/json/new?${encodeURIComponent(url)}`,{method:'PUT'})).json()
  socket=new WebSocket(target.webSocketDebuggerUrl); await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
  let id=0; const pending=new Map(); socket.onmessage=({data})=>{const m=JSON.parse(data), p=pending.get(m.id); if(p){pending.delete(m.id); m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))})
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true}); if(r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));return r.result.value}
  const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,100))}throw Error(`timeout: ${expression}`)}
  async function shortcut(modifiers){await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'f',code:'KeyF',windowsVirtualKeyCode:70,nativeVirtualKeyCode:70,modifiers});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'f',code:'KeyF',windowsVirtualKeyCode:70,nativeVirtualKeyCode:70,modifiers})}
  for(const locale of ['en','fa']) {
    await send('Page.navigate',{url:url+'?locale='+locale}); await wait(`document.documentElement.lang === '${locale}' && !!document.querySelector('#editor-search')`)
    await evaluate('document.querySelector(".word").click()'); await wait('!!document.querySelector(".word-input")')
    await evaluate(`(()=>{const input=document.querySelector('.word-input'); const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; setter.call(input,'changed'); input.dispatchEvent(new Event('input',{bubbles:true}));})()`)
    await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13}); await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await wait(`document.querySelector('.word bdi')?.textContent === 'changed'`)
    const button = label => `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)})`
    const undo = button(locale === 'fa' ? 'واگرد' : 'Undo'), redo = button(locale === 'fa' ? 'بازانجام' : 'Redo')
    for (const version of ['original','normalized']) {
      await evaluate(`window.fixtureSettings.textVersion=${JSON.stringify(version)}`)
      await wait(`document.querySelector('.word bdi')?.textContent === 'hello'`)
      await evaluate(`${undo}.click()`)
      await wait(`window.fixtureSettings.textVersion === 'edited' && document.querySelector('.word bdi')?.textContent === 'hello'`)
      assert.equal(await evaluate(`${redo}.disabled`), false)
      await evaluate(`window.fixtureSettings.textVersion=${JSON.stringify(version)}`)
      await evaluate(`${redo}.click()`)
      await wait(`window.fixtureSettings.textVersion === 'edited' && document.querySelector('.word bdi')?.textContent === 'changed'`)
    }
    console.log(`${locale}: undo/redo updates edited projection after version switches`)
    for(const [name,modifier] of [['Ctrl+F',2],['Meta+F',4]]) {
      await evaluate('document.querySelector(".word").focus()'); await shortcut(modifier)
      assert.equal(await evaluate('document.activeElement.id'),'editor-search',`${locale} ${name} should focus search`)
      await evaluate('document.querySelector(".word").click()'); await wait('!!document.querySelector(".word-input")')
      assert.equal(await evaluate('document.activeElement.className'),'word-input')
      await shortcut(modifier)
      assert.equal(await evaluate('document.activeElement.className'),'word-input',`${locale} ${name} must preserve editing focus`)
      await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); await wait('!document.querySelector(".word-input")')
      console.log(`${locale} ${name}: search focused; word input retained focus`)
    }
  }
} finally {
  socket?.close(); if(chrome){chrome.kill('SIGTERM'); await new Promise(resolve=>{if(chrome.exitCode!==null || chrome.signalCode!==null)resolve();else chrome.once('exit',resolve)})} if(server) await new Promise(resolve=>server.close(resolve)); await rm(temp,{recursive:true,force:true})
}
