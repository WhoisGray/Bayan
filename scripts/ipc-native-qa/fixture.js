// SPDX-License-Identifier: GPL-3.0-or-later
const { invoke } = window.__TAURI__.core;
const role = new URLSearchParams(location.search).get('role');
async function expectReject(command, expected) {
  try { await invoke(command); } catch (error) {
    if (String(error).includes(expected)) return;
    throw new Error(`${role}: ${command}: unexpected rejection ${error}`);
  }
  throw new Error(`${role}: ${command} unexpectedly allowed`);
}
async function run() {
  if (role === 'main') {
    const info = await invoke('runtime_info');
    if (!info.engineReady || typeof info.logicalCores !== 'number') throw new Error('invalid runtime info');
    await expectReject('stop_recording', 'No active transcription');
  } else {
    await expectReject('runtime_info', 'Command not authorized for this window');
    await expectReject('stop_recording', 'Command not authorized for this window');
  }
  await invoke('done', {error:''});
}
run().catch(error => invoke('done', {error:String(error.stack || error)}));
