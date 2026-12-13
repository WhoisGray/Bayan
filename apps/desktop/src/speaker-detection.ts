import { invoke } from '@tauri-apps/api/core'
import type { Turn } from '../../../packages/transcript-utils/speakers.ts'
import type { Key } from './i18n'
import { reactive } from './react-store'
import { applyTurns, sessionId } from './store'

export interface SpeakerModel { ready: boolean; host: string; bytes: number }
const errors = { busy: 'detect_error_busy', no_audio: 'detect_error_no_audio', models_missing: 'detect_error_models_missing', offline: 'detect_error_offline', timed_out: 'detect_error_timed_out', download_failed: 'detect_error_download_failed', wrong_file: 'detect_error_wrong_file', storage_failed: 'detect_error_storage_failed' } as const satisfies Record<string, Key>
export function detectionErrorKey(error: unknown): Key {
  return typeof error === 'string' && Object.hasOwn(errors, error) ? errors[error as keyof typeof errors] : 'detect_error_detection_failed'
}

/** `asking` holds the model to show while the user decides about the download. `session` is the one `message` is about. */
export const detection = reactive({ state: '' as '' | 'downloading' | 'detecting', asking: null as SpeakerModel | null, message: '' as Key | '', session: '' })

/** Nothing is downloaded here: without the model the user is asked first. */
export async function detectSpeakers() {
  if (detection.state) return
  Object.assign(detection, { state: 'detecting', message: '', session: sessionId.value })
  const { session } = detection
  try {
    const model = await invoke<SpeakerModel>('speakers_model')
    if (!model.ready) { detection.asking = model; return }
    const turns = await invoke<Turn[]>('speakers_detect')
    // The result belongs to the transcript it was started for.
    if (sessionId.value !== session) return
    if (turns.length) applyTurns(turns); else detection.message = 'detect_none'
  } catch (error) { detection.message = detectionErrorKey(error) } finally { detection.state = '' }
}
export async function downloadModel() {
  if (detection.state || !detection.asking) return
  Object.assign(detection, { state: 'downloading', asking: null, message: '' })
  try { await invoke('speakers_download') } catch (error) { detection.message = detectionErrorKey(error); return } finally { detection.state = '' }
  await detectSpeakers()
}
