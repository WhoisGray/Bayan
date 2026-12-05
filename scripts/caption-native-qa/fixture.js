// SPDX-License-Identifier: GPL-3.0-or-later
// Synthetic three-window Tauri fixture. No app data or audio is accessed.
const { invoke, Channel } = window.__TAURI__.core;
const role = new URLSearchParams(location.search).get('role');
const sync = (key, value = false) => invoke('fixture_sync', { key, value });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const messages = () => { const received = []; return { received, channel: new Channel(message => received.push(message)) }; };
async function wait(predicate, name) {
  for (let i = 0; i < 300; i++) { if (await predicate()) return; await delay(20); }
  throw new Error(`timeout: ${name}`);
}
async function denied(command, args = {}, expected = 'Command not authorized for this window') {
  try { await invoke(command, args); } catch (error) {
    if (String(error).includes(expected)) return;
    throw new Error(`${role}: ${command} rejected for unexpected reason: ${error}`);
  }
  throw new Error(`${role}: ${command} unexpectedly allowed`);
}
function equal(actual, expected, name) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${name}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
}
async function run() {
  if (role === 'rogue') {
    const { channel } = messages();
    await denied('caption_register', { id: 'rogue-1', channel });
    await denied('caption_unregister', { id: 'rogue-1' });
    await denied('caption_publish', { id: 'main-2', revision: 1, snapshot: { text: 'unauthorized' } });
    await denied('caption_use_original');
    await sync('rogue', true);
  } else if (role === 'main') {
    const old = messages(), current = messages(), final = messages();
    await invoke('caption_register', { id: 'main-1', channel: old.channel });
    await sync('main', true);
    await wait(() => sync('widget'), 'widget registered');
    await wait(() => old.received.some(x => x.type === 'ready'), 'initial ready');
    await invoke('caption_register', { id: 'main-2', channel: current.channel });
    await wait(() => current.received.some(x => x.type === 'ready'), 'replacement ready');
    await invoke('caption_unregister', { id: 'main-1' }); // stale cleanup must not remove replacement
    await denied('caption_use_original');
    await denied('caption_register', { id: '', channel: new Channel() }, 'Invalid caption registration');
    await denied('caption_publish', { id: 'main-2', revision: 1, snapshot: { text: 'x'.repeat(17000) } }, 'Caption snapshot too large');
    await sync('main-replaced', true);
    await wait(() => sync('widget-replaced'), 'widget replaced');
    for (let sequence = 1; sequence <= 3; sequence++) {
      await invoke('caption_publish', { id: 'main-2', revision: sequence, snapshot: { text: 'synthetic-only', sequence } });
    }
    await invoke('caption_publish', { id: 'main-2', revision: 2, snapshot: { sequence: 99 } });
    await invoke('caption_publish', { id: 'main-2', revision: 3, snapshot: { sequence: 100 } });
    await denied('caption_publish', { id: 'main-1', revision: 100, snapshot: { sequence: 100 } }, 'Caption registration is no longer active');
    await sync('published', true);
    await wait(() => current.received.some(x => x.type === 'use-original'), 'replacement main channel');
    await wait(() => sync('widget-unregistered'), 'widget unregistered');
    await invoke('caption_publish', { id: 'main-2', revision: 4, snapshot: { text: 'unregistered', sequence: 4 } });
    await sync('published-while-unregistered', true);
    await wait(() => sync('widget-final'), 'widget final registration');
    await invoke('caption_publish', { id: 'main-2', revision: 5, snapshot: { text: 'sentinel', sequence: 5 } });
    await wait(() => sync('widget-checked'), 'widget checks');
    await invoke('caption_unregister', { id: 'main-2' });
    await sync('main-unregistered', true);
    await wait(() => sync('original-while-unregistered'), 'original while unregistered');
    await invoke('caption_register', { id: 'main-3', channel: final.channel });
    await wait(() => final.received.some(x => x.type === 'ready'), 'final ready');
    await invoke('caption_publish', { id: 'main-3', revision: 1, snapshot: { sequence: 6 } });
    await denied('caption_publish', { id: 'main-2', revision: 999, snapshot: { sequence: 999 } }, 'Caption registration is no longer active');
    await sync('main-final', true);
    await wait(() => final.received.some(x => x.type === 'use-original'), 'final original');
    await wait(() => sync('rogue'), 'rogue authorization');
    await delay(200); // bounded observation for absence, not proof of eventual non-delivery
    equal(old.received.map(x => x.type), ['ready'], 'old main messages');
    equal(current.received.map(x => x.type), ['ready', 'ready', 'use-original', 'ready'], 'replacement main messages');
    equal(final.received.map(x => x.type), ['ready', 'use-original'], 'final main messages');
    await invoke('caption_unregister', { id: 'main-3' });
    await sync('main-finished', true);
    await wait(() => sync('widget-finished'), 'widget cleanup');
    await invoke('fixture_finish', { error: '' });
  } else {
    const old = messages(), current = messages(), final = messages();
    await wait(() => sync('main'), 'main registered');
    await invoke('caption_register', { id: 'widget-1', channel: old.channel });
    await sync('widget', true);
    await wait(() => sync('main-replaced'), 'main replaced');
    await invoke('caption_register', { id: 'widget-2', channel: current.channel });
    await invoke('caption_unregister', { id: 'widget-1' });
    await sync('widget-replaced', true);
    await wait(() => sync('published'), 'publish');
    await wait(() => current.received.length >= 3, 'ordered snapshots');
    equal(current.received.map(x => [x.type, x.epoch, x.revision, x.snapshot.sequence]), [['snapshot', 2, 1, 1], ['snapshot', 2, 2, 2], ['snapshot', 2, 3, 3]], 'snapshot envelope and order');
    await denied('caption_publish', { id: 'main-2', revision: 1, snapshot: { text: 'unauthorized' } });
    await invoke('caption_use_original');
    await invoke('caption_unregister', { id: 'widget-2' });
    await sync('widget-unregistered', true);
    await wait(() => sync('published-while-unregistered'), 'publish without widget');
    await invoke('caption_register', { id: 'widget-3', channel: final.channel });
    await sync('widget-final', true);
    await wait(() => final.received.length >= 1, 'sentinel snapshot');
    await delay(200);
    equal(old.received, [], 'old widget messages');
    equal(current.received.map(x => x.snapshot.sequence), [1, 2, 3], 'unregistered widget messages');
    equal(final.received.map(x => x.snapshot.sequence), [5], 'final widget messages');
    await sync('widget-checked', true);
    await wait(() => sync('main-unregistered'), 'main unregistered');
    await invoke('caption_use_original');
    await sync('original-while-unregistered', true);
    await wait(() => sync('main-final'), 'main final registration');
    await wait(() => final.received.length >= 2, 'reset revision snapshot');
    await delay(200);
    equal(final.received.map(x => [x.type, x.epoch, x.revision, x.snapshot.sequence]), [['snapshot', 2, 5, 5], ['snapshot', 3, 1, 6]], 'new registration resets revision and rejects stale registration');
    await invoke('caption_use_original');
    await wait(() => sync('main-finished'), 'main cleanup');
    await invoke('caption_unregister', { id: 'widget-3' });
    await sync('widget-finished', true);
  }
}
run().catch(async error => { await invoke('fixture_finish', { error: String(error.stack || error) }); });
