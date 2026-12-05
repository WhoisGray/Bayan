// SPDX-License-Identifier: GPL-3.0-or-later
const { invoke, Channel } = window.__TAURI__.core;
const role = new URLSearchParams(location.search).get('role');
const received = [];
const channel = new Channel();
channel.onmessage = message => received.push(message);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function run() {
  if (role !== 'main') {
    try { await invoke('synthetic', { channel }); throw Error('unauthorized invocation succeeded'); }
    catch (e) { if (!String(e).includes('Command not authorized for this window')) throw e; }
    await wait(1500);
    if (received.length) throw Error(`${role} received unexpected channel messages`);
  } else {
    await invoke('synthetic', { channel });
    const deadline = Date.now() + 10000;
    while (received.length < 7 && Date.now() < deadline) await wait(20);
    await wait(300);
    const word = text => ({text,start:1,end:2,join:false});
    const expected = [
      {type:'start',payload:{kind:'live',name:null}},
      {type:'status',payload:{state:'loading',code:'loading_model',message:'Loading the speech model'}},
      {type:'event',payload:{type:'partial',open:[word('draft')],tail:[word('tail')]}},
      {type:'event',payload:{type:'language',lang:'fa'}},
      {type:'event',payload:{type:'commit',words:[word('سلام')]}},
      {type:'event',payload:{type:'eou',at:2,p:0.5}},
      {type:'status',payload:{state:'idle',code:'done',message:'Ready'}},
    ];
    // Compare structural values rather than relying on object key order.
    const normalize = value => Array.isArray(value) ? value.map(normalize) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k,normalize(value[k])])) : value;
    if (JSON.stringify(normalize(received)) !== JSON.stringify(normalize(expected))) throw Error(`delivery/order mismatch: ${JSON.stringify(received)}`);
    console.log('ASR_FIXTURE_MAIN_ORDER_PASS: start,status,partial,language,commit,eou,status');
  }
  await invoke('done',{error:''});
}
run().catch(error => invoke('done',{error:`${role}: ${`${String(error)} ${String(error.stack || '')}`}`}));
