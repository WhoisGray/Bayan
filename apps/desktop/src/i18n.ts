import { computed } from './react-store'
import { settings } from './store'

export type Locale = 'fa' | 'en'

const en = {
  update_check: 'Check for updates', update_checking: 'Checking for updates…', update_current: 'Bayan is up to date.',
  update_available: 'Update available', update_download: 'Download update', update_downloading: 'Downloading update…',
  update_ready: 'Ready to install', update_install: 'Install and restart', update_installing: 'Installing update…',
  update_installed: 'Update installed.', update_restart: 'Restart Bayan', update_failed: 'Could not update Bayan. Open About to try again.',
  update_restart_warning: 'Installing restarts Bayan and clears the current session. Continue?',
  appName: 'Bayan',
  tagline: 'Offline transcription',
  nav_home: 'Home', nav_live: 'Live transcription', nav_files: 'File transcription', nav_editor: 'Transcript editor',
  nav_settings: 'Settings', nav_about: 'About', nav_label: 'Workspace',
  badge_device: 'On this device',
  state_idle: 'Ready', state_loading: 'Loading', state_recording: 'Recording', state_processing: 'Transcribing', state_stopping: 'Finishing', state_error: 'Error',
  code_choose_file: 'Choose an audio or video file', code_loading_model: 'Loading the speech model', code_starting_microphone: 'Starting the microphone',
  code_recording: 'Recording', code_transcribing_file: 'Transcribing the file', code_transcribing_ffmpeg: 'Converting with ffmpeg and transcribing at the same time',
  code_finalizing: 'Finalizing the transcript', code_done: 'Done', code_cancelled: 'Cancelled', code_stopped_unexpectedly: 'Recognition stopped unexpectedly',
  error_prefix: 'Could not finish',
  desktop_only: 'Open the Bayan desktop app to use transcription.',

  home_title: 'Workspace', home_studio: 'Transcription studio',
  home_intro: 'Turn meetings and recordings into Persian and English transcripts.',
  home_start_live: 'Start live transcription', home_open_file: 'Transcribe a file',
  home_quick: 'Quick actions',
  home_live_desc: 'Speak into the microphone and watch the text appear.', home_files_desc: 'Open a recording or a video and get a transcript.',
  home_editor_desc: 'Correct words, then export the result.', home_settings_desc: 'Language, fonts and appearance.',
  home_system: 'This device', home_engine: 'Recognition engine', home_engine_value: 'TinyASR · Persian and English', home_engine_ready: 'Ready',
  home_privacy: 'Privacy', home_privacy_value: 'Processed locally', home_privacy_note: 'Audio is not sent anywhere.',
  home_hardware: 'Processor', home_cores: 'logical cores', home_ffmpeg: 'Audio converter (ffmpeg)',
  home_ffmpeg_found: 'Available', home_ffmpeg_missing: 'Not found', home_ffmpeg_note_found: 'Opus and other formats are converted while transcribing.',
  home_ffmpeg_note_missing: 'Install ffmpeg to open Opus and other less common formats.',
  home_formats: 'Supported formats', home_formats_native: 'Opened directly', home_formats_ffmpeg: 'Needs ffmpeg',
  home_last: 'Last transcript', home_last_empty: 'Nothing transcribed yet in this session.', home_open_editor: 'Open in editor',
  stat_segments: 'Segments', stat_words: 'Words',

  caption_title: 'System audio captions', caption_desc: 'Captions float above other apps.',
  caption_open: 'Open live captions', caption_stop: 'Stop captions', caption_target: 'Caption language',
  caption_original: 'Original speech', caption_wait: 'Waiting for speech…', caption_connect: 'Opening system audio…',
  caption_smaller: 'Smaller text', caption_larger: 'Larger text', caption_translation: 'Translating…',
  caption_setup: 'Translation uses the AI provider and model chosen in Settings. An online provider receives the caption text continuously while captions run.',
  caption_publish_failed: 'Could not update the caption window, or the update is taking too long. Its text may be out of date. Retry queues the latest update until any ongoing request finishes; it cannot cancel a stuck request. If it never finishes, restart Bayan.', caption_publish_retry: 'Retry caption update',
  caption_use_original: 'Use original speech',
  caption_retry: 'Retry translation', code_starting_system: 'Opening system output', code_system_audio: 'Listening to system output',
  live_intro: 'Record speech and follow the transcript as it unfolds.', live_mic: 'Microphone',
  files_title: 'Audio or video file', files_choose: 'Choose a file',
  workers_label: 'Workers', workers_auto: 'Automatic',
  run_done: 'Transcribed', run_workers: 'workers', run_audio: 'audio', run_speed: '× real time', unit_seconds: 's', unit_minutes: 'min',
  workers_note: 'Text appears in order, one finished sentence at a time.',
  workers_note_auto: 'Choosing Persian or English makes file transcription many times faster than Persian and English.',
  files_wma_error: 'Try converting the WMA file to WAV and selecting it again.',
  lang_label: 'Recognition language', lang_auto: 'Persian and English', lang_fa: 'Persian', lang_en: 'English',
  start_recording: 'Start recording', stop_recording: 'Stop recording', cancel: 'Cancel',
  save_session_text: 'Save session text (TXT)',
  export_snapshot: 'Session snapshot (JSON)', export_snapshot_note: 'Private text snapshot: original, edits and projections of committed words, plus separate provisional words. Times are estimates. No audio; not a restorable project. Maximum 64 MiB of UTF-8.',
  transcript: 'Transcript', timestamps: 'Timestamps', copy: 'Copy', clear: 'Clear', export: 'Export', copied: 'Copied to the clipboard.',
  copy_failed: 'Could not copy. Select the text and copy it manually.', saved: 'File saved.', save_failed: 'Could not save the file.',
  empty_title: 'Your transcript will appear here', empty_live: 'Start a recording and speak into your microphone.', empty_file: 'Text appears as speech is detected.',
  engine_language: 'Engine language', backend: 'Backend', backend_cpu: 'Native CPU',
  privacy_note: 'Recognition runs on this device. Word times are estimates from the recognition model.',

  editor_title: 'Transcript editor', editor_intro: 'Double-click a word or press Enter to edit. Click once to play available audio. Original words and timings are preserved.',
  editor_empty: 'There is no transcript to edit yet.',
  editor_search: 'Search transcript', editor_search_previous: 'Previous result', editor_search_next: 'Next result', editor_search_none: 'No matching segments', editor_search_of: 'of', editor_search_results: 'matching segments',
  editor_version: 'Text to export', version_original: 'Original', version_normalized: 'Normalized Persian', version_edited: 'With my edits',
  editor_edited: 'Edited words', editor_reset: 'Undo all edits', editor_edit_hint: 'Press Enter to save or Escape to cancel.', editor_word_hint: 'Click to play from here, double-click to edit',
  player_play: 'Play', player_pause: 'Pause', player_back: 'Back 5 seconds', player_forward: 'Forward 5 seconds', player_speed: 'Playback speed',
  player_waveform: 'Audio position', player_play_from: 'Play from here', player_word_hint: 'Click any word to play the audio from that point.',
  player_truncated: 'Only the first two hours of this session are kept for playback.',
  editor_needs_review: 'Edited word: its timing was not re-aligned.', editor_export_error: 'This transcript could not be exported:',
  normalized_note: 'Normalized Persian replaces Arabic ي and ك with Persian ی and ک. Nothing else is changed.',

  glass_appearance: 'Home glass', glass_regular: 'Frosted', glass_clear: 'Clear',
  settings_title: 'Settings', settings_intro: 'Changes are saved on this device automatically.',
  settings_ui_language: 'Interface language', settings_ui_language_note: 'Switches the whole interface, including its reading direction.',
  settings_font: 'Persian font', settings_font_note: 'Used automatically for Persian text, in the interface and in transcripts. English text keeps its own font.',
  settings_size: 'Transcript text size', settings_preview: 'Preview', preview_fa: 'سلام، این نمونه‌ای از متن فارسی است. ۱۲۳۴۵۶۷۸۹۰', preview_en: 'The quick brown fox jumps over the lazy dog. 1234567890',
  settings_auto_detect: 'Each transcript segment is checked on its own: Persian text is laid out right to left in the Persian font, and English text left to right.',
  ai_title: 'AI connection', ai_intro: 'Used for summaries and caption translation. Speech recognition always stays on this device.',
  ai_desktop_only: 'Open the Bayan desktop app to connect an AI provider.',
  ai_provider: 'Provider', ai_provider_ollama: 'Ollama (this device)', ai_provider_lmstudio: 'LM Studio (this device)', ai_provider_openrouter: 'OpenRouter', ai_provider_openai: 'OpenAI', ai_provider_custom: 'Custom',
  ai_base_url: 'Server address', ai_key: 'API key', ai_key_save: 'Save key', ai_key_delete: 'Delete key',
  ai_key_saved: 'A key is saved in this system’s password store.', ai_key_optional: 'Usually not needed for a local server.', ai_key_missing: 'No key saved. It will be kept in this system’s password store.',
  ai_model: 'Model', ai_model_note: 'Choose from the list or type the exact name.', ai_models_load: 'Load models', ai_models_available: 'Available models', ai_models_none: 'No models found.',
  ai_notice: 'Transcript text will be sent to', ai_confirm: 'Allow sending', ai_confirmed: 'Allowed', ai_consent_title: 'Send the transcript online?',
  ai_test: 'Test connection', ai_testing: 'Connecting…', ai_test_ok: 'Connected. The model answered.',
  ai_error_offline: 'Could not reach the server. Check that it is running and that the address is correct.',
  ai_error_bad_key: 'The provider rejected the API key. Check it in Settings > AI connection.',
  ai_error_no_credit: 'The provider account has no credit left.',
  ai_error_rate_limited: 'The provider is limiting requests. Wait a little, then retry.',
  ai_error_model_missing: 'The provider does not have this model. Choose another one in Settings > AI connection.',
  ai_error_timed_out: 'The provider took too long to answer. Retry, or choose a faster model.',
  ai_error_text_too_long: 'The text is too long for this model. Choose a model with a larger context.',
  ai_error_empty_reply: 'The model returned no text. Retry, or choose another model.',
  ai_error_request_failed: 'The provider did not return a usable answer. Check the server address and the model, then retry.',
  ai_error_not_configured: 'Choose a provider and model in Settings > AI connection.',
  ai_error_consent_required: 'Allow sending text to this provider in Settings > AI connection.',
  ai_error_invalid_url: 'Enter an address that starts with https://. Only localhost and 127.0.0.1 can use http://.',
  ai_error_invalid_input: 'This value is not valid. Check it and retry.',
  ai_error_keychain_failed: 'Could not use the system password store. Unlock it or save the key again.',
  ai_error_settings_failed: 'Could not save the AI settings on this device.',
  summary_title: 'Summary', summary_template: 'Summary type', summary_short: 'Short summary', summary_minutes: 'Meeting minutes', summary_actions: 'Action items', summary_call: 'Call summary',
  summary_language: 'Summary language', summary_same: 'Same as transcript', summary_start: 'Summarize', summary_running: 'Summarizing…',
  summary_note: 'Uses the text version selected above. Long transcripts are sent in several requests. Check the result; AI can make mistakes.',
  summary_incomplete: 'This summary may be incomplete.', summary_save: 'Save Markdown', summary_open_settings: 'Open Settings',

  nav_history: 'History', history_title: 'History', history_intro: 'Your saved transcripts, stored on this device only.',
  history_setting: 'Save history', history_setting_note: 'Saves finished transcripts with their word times, edits and summaries on this device. Audio is not saved, and the saved text is not encrypted. Turning this off keeps what is already saved.',
  history_off: 'History is off, so new transcripts and edits are not saved.', history_open_settings: 'Open Settings',
  history_search: 'Search all transcripts', history_empty: 'No saved transcripts', history_empty_on: 'A transcript appears here when its recording or file finishes.', history_none: 'No transcript matches this search.',
  history_live: 'Microphone recording', history_system: 'System audio', history_file: 'File',
  history_edited: 'Edited', history_summarized: 'Summary', history_date_unknown: 'Unknown date', history_more: 'Show more',
  history_open: 'Open', history_rename: 'Rename', history_name: 'New name', history_save_name: 'Save', history_delete: 'Delete',
  history_delete_title: 'Delete this transcript?', history_delete_note: 'It will be removed from history with its edits and summary. This cannot be undone.',
  history_replace: 'Opening a saved transcript will replace the current one, which is not saved in history. Export anything you need first. Continue?',
  history_saved: 'Saved in history. Edits and summaries are saved automatically.', history_paused: 'History is off, so further edits are not saved.', history_retry: 'Try again',
  history_no_audio: 'Audio is not kept in history, so there is no playback.',
  history_error_active: 'Finish the current transcription first.', history_error_invalid_input: 'This value is not valid. Check it and try again.',
  history_error_too_large: 'This transcript is too large to save in history. Export it instead.', history_error_disabled: 'Turn on history in Settings first.',
  history_error_not_found: 'This transcript is no longer in history.',
  history_error_unsafe_location: 'The history file or folder has unexpected permissions or contents, so Bayan did not open or change it.',
  history_error_newer_version: 'This history was saved by a newer version of Bayan. Update Bayan to open it.',
  history_error_busy: 'Another copy of Bayan is using the history. Close it and try again.',
  history_error_settings_failed: 'The history setting could not be saved on this device.',
  history_error_storage_failed: 'History could not be read or saved. Check the free disk space and try again.',

  about_title: 'About Bayan', about_body: 'Local speech recognition with TinyASR. Built by whoisgray. Licensed under the GNU GPL.',
  about_os: 'Operating system', about_arch: 'Architecture', about_cores: 'Logical cores', about_ffmpeg: 'FFmpeg', about_fonts: 'Fonts',
  about_fonts_value: 'Vazirmatn, Estedad, Sahel, Shabnam, Samim, Parastoo, Gandom, Noto Naskh Arabic, Inter and JetBrains Mono (SIL Open Font License).',
} as const

export type Key = keyof typeof en

const fa: Record<Key, string> = {
  update_check: 'بررسی به‌روزرسانی', update_checking: 'در حال بررسی به‌روزرسانی…', update_current: 'بیان به‌روز است.',
  update_available: 'نسخهٔ تازه آمادهٔ دانلود است', update_download: 'دانلود به‌روزرسانی', update_downloading: 'در حال دانلود…',
  update_ready: 'آمادهٔ نصب', update_install: 'نصب و اجرای دوباره', update_installing: 'در حال نصب به‌روزرسانی…',
  update_installed: 'به‌روزرسانی نصب شد.', update_restart: 'اجرای دوبارهٔ بیان', update_failed: 'به‌روزرسانی انجام نشد. در بخش «درباره» دوباره تلاش کنید.',
  update_restart_warning: 'با نصب به‌روزرسانی، بیان دوباره اجرا می‌شود و نشست فعلی پاک می‌شود. ادامه می‌دهید؟',
  appName: 'بیان',
  tagline: 'تبدیل گفتار آفلاین',
  nav_home: 'صفحه اصلی', nav_live: 'تبدیل زنده گفتار', nav_files: 'تبدیل فایل به متن', nav_editor: 'ویرایشگر متن',
  nav_settings: 'تنظیمات', nav_about: 'درباره', nav_label: 'فضای کار',
  badge_device: 'روی همین دستگاه',
  state_idle: 'آماده', state_loading: 'در حال بارگذاری', state_recording: 'در حال ضبط', state_processing: 'در حال تبدیل', state_stopping: 'در حال پایان', state_error: 'خطا',
  code_choose_file: 'یک فایل صوتی یا تصویری انتخاب کنید', code_loading_model: 'در حال بارگذاری مدل گفتار', code_starting_microphone: 'در حال روشن کردن میکروفون',
  code_recording: 'در حال ضبط', code_transcribing_file: 'در حال تبدیل فایل به متن', code_transcribing_ffmpeg: 'تبدیل قالب با ffmpeg و تبدیل به متن همزمان انجام می‌شود',
  code_finalizing: 'در حال نهایی کردن متن', code_done: 'انجام شد', code_cancelled: 'لغو شد', code_stopped_unexpectedly: 'تشخیص گفتار ناگهان متوقف شد',
  error_prefix: 'کار کامل نشد',
  desktop_only: 'برای تبدیل گفتار، برنامهٔ دسکتاپ بیان را باز کنید.',

  home_title: 'میز کار', home_studio: 'استودیوی گفتار',
  home_intro: 'گفت‌وگوی جلسه یا فایل ضبط‌شده را به متن فارسی و انگلیسی تبدیل کنید.',
  home_start_live: 'شروع تبدیل زنده', home_open_file: 'تبدیل یک فایل',
  home_quick: 'دسترسی سریع',
  home_live_desc: 'در میکروفون صحبت کنید و متن را همزمان ببینید.', home_files_desc: 'یک فایل صوتی یا ویدیویی را باز کنید و متن آن را بگیرید.',
  home_editor_desc: 'کلمه‌ها را اصلاح کنید و خروجی بگیرید.', home_settings_desc: 'زبان، فونت و ظاهر برنامه.',
  home_system: 'این دستگاه', home_engine: 'موتور تشخیص گفتار', home_engine_value: 'TinyASR · فارسی و انگلیسی', home_engine_ready: 'آماده',
  home_privacy: 'حریم خصوصی', home_privacy_value: 'پردازش محلی', home_privacy_note: 'صدا به هیچ جایی ارسال نمی‌شود.',
  home_hardware: 'پردازنده', home_cores: 'هسته منطقی', home_ffmpeg: 'مبدل صدا (ffmpeg)',
  home_ffmpeg_found: 'در دسترس', home_ffmpeg_missing: 'پیدا نشد', home_ffmpeg_note_found: 'Opus و قالب‌های دیگر هنگام تبدیل به متن تبدیل می‌شوند.',
  home_ffmpeg_note_missing: 'برای باز کردن Opus و قالب‌های کمتر رایج، ffmpeg را نصب کنید.',
  home_formats: 'قالب‌های پشتیبانی‌شده', home_formats_native: 'مستقیم باز می‌شوند', home_formats_ffmpeg: 'نیازمند ffmpeg',
  home_last: 'آخرین متن', home_last_empty: 'در این نشست هنوز چیزی تبدیل نشده است.', home_open_editor: 'باز کردن در ویرایشگر',
  stat_segments: 'بخش‌ها', stat_words: 'کلمه‌ها',

  caption_title: 'زیرنویس صدای سیستم', caption_desc: 'زیرنویس روی پنجره‌های دیگر نمایش داده می‌شود.',
  caption_open: 'فعال کردن زیرنویس', caption_stop: 'توقف زیرنویس', caption_target: 'زبان زیرنویس',
  caption_original: 'زبان اصلی گفتار', caption_wait: 'منتظر گفتار…', caption_connect: 'در حال باز کردن خروجی صدا…',
  caption_smaller: 'کوچک‌تر کردن متن', caption_larger: 'بزرگ‌تر کردن متن', caption_translation: 'در حال ترجمه…',
  caption_setup: 'ترجمه با سرویس و مدلی انجام می‌شود که در تنظیمات انتخاب کرده‌اید. سرویس آنلاین تا پایان زیرنویس، متن آن را پیوسته دریافت می‌کند.',
  caption_publish_failed: 'به‌روزرسانی پنجرهٔ زیرنویس انجام نشد یا بیش از حد طول کشیده است. ممکن است متن آن قدیمی باشد. تلاش دوباره آخرین متن را تا پایان درخواست جاری در صف نگه می‌دارد و درخواست گیرکرده را لغو نمی‌کند. اگر درخواست هرگز تمام نشد، بیان را دوباره اجرا کنید.', caption_publish_retry: 'تلاش دوباره برای به‌روزرسانی زیرنویس',
  caption_use_original: 'نمایش گفتار اصلی',
  caption_retry: 'تلاش دوباره برای ترجمه', code_starting_system: 'در حال اتصال به خروجی صدای سیستم', code_system_audio: 'در حال گوش دادن به خروجی سیستم',
  live_intro: 'گفتار را ضبط کنید و متن را همزمان با صحبت دنبال کنید.', live_mic: 'میکروفون',
  files_title: 'فایل صوتی یا ویدیویی', files_choose: 'انتخاب فایل',
  workers_label: 'تعداد ورکر', workers_auto: 'خودکار',
  run_done: 'تبدیل انجام شد', run_workers: 'ورکر', run_audio: 'صدای', run_speed: 'برابر سریع‌تر از زمان واقعی', unit_seconds: 'ثانیه', unit_minutes: 'دقیقه',
  workers_note: 'متن به ترتیب و جمله‌به‌جمله نمایش داده می‌شود.',
  workers_note_auto: 'اگر زبان را «فارسی» یا «انگلیسی» انتخاب کنید، تبدیل فایل چندین برابر سریع‌تر از حالت «فارسی و انگلیسی» انجام می‌شود.',
  files_wma_error: 'فایل WMA را به WAV تبدیل کنید و دوباره انتخاب کنید.',
  lang_label: 'زبان تشخیص', lang_auto: 'فارسی و انگلیسی', lang_fa: 'فارسی', lang_en: 'انگلیسی',
  start_recording: 'شروع ضبط', stop_recording: 'توقف ضبط', cancel: 'لغو',
  save_session_text: 'ذخیرهٔ متن جلسه (TXT)',
  export_snapshot: 'نمای متن جلسه (JSON)', export_snapshot_note: 'نمای متنی خصوصی شامل اصل، ویرایش‌ها و نسخه‌های نمایشی واژه‌های نهایی و نیز واژه‌های موقت به‌صورت جداگانه است. زمان‌ها تخمینی‌اند. صدا ندارد و پروژهٔ قابل بازیابی نیست. حداکثر ۶۴ میبی‌بایت UTF-8.',
  transcript: 'متن', timestamps: 'زمان‌ها', copy: 'کپی', clear: 'پاک کردن', export: 'خروجی', copied: 'در کلیپ‌بورد کپی شد.',
  copy_failed: 'کپی انجام نشد. متن را انتخاب کنید و دستی کپی کنید.', saved: 'فایل ذخیره شد.', save_failed: 'فایل ذخیره نشد.',
  empty_title: 'متن شما اینجا نمایش داده می‌شود', empty_live: 'ضبط را شروع کنید و در میکروفون صحبت کنید.', empty_file: 'با تشخیص گفتار، متن اینجا نمایش داده می‌شود.',
  engine_language: 'زبان موتور', backend: 'پردازش', backend_cpu: 'پردازنده (CPU)',
  privacy_note: 'تشخیص گفتار روی همین دستگاه انجام می‌شود. زمان کلمه‌ها تخمینی و از مدل تشخیص گرفته شده است.',

  editor_title: 'ویرایشگر متن', editor_intro: 'با دو کلیک یا کلید Enter واژه را ویرایش کنید. با یک کلیک صدای آن را بشنوید. متن و زمان اصلی حفظ می‌شوند.',
  editor_empty: 'برای شروع، گفتار ضبط کنید یا فایل باز کنید.',
  editor_search: 'جست‌وجو در متن', editor_search_previous: 'نتیجهٔ قبلی', editor_search_next: 'نتیجهٔ بعدی', editor_search_none: 'بخشی پیدا نشد', editor_search_of: 'از', editor_search_results: 'بخش مطابق',
  editor_version: 'متنِ خروجی', version_original: 'اصلی', version_normalized: 'فارسی یکدست‌شده', version_edited: 'همراه با ویرایش‌های من',
  editor_edited: 'کلمه‌های ویرایش‌شده', editor_reset: 'بازگردانی همه ویرایش‌ها', editor_edit_hint: 'برای ذخیره Enter و برای انصراف Escape را بزنید.', editor_word_hint: 'کلیک: پخش از همین‌جا، دوبار کلیک: ویرایش',
  player_play: 'پخش', player_pause: 'توقف', player_back: '۵ ثانیه عقب', player_forward: '۵ ثانیه جلو', player_speed: 'سرعت پخش',
  player_waveform: 'موقعیت صدا', player_play_from: 'پخش از همین‌جا', player_word_hint: 'روی هر کلمه کلیک کنید تا صدا از همان نقطه پخش شود.',
  player_truncated: 'فقط دو ساعت اول این نشست برای پخش نگه داشته می‌شود.',
  editor_needs_review: 'کلمه ویرایش‌شده؛ زمان آن دوباره هم‌تراز نشده است.', editor_export_error: 'گرفتن خروجی از این متن ممکن نشد:',
  normalized_note: 'در فارسی یکدست‌شده «ي» و «ك» عربی به «ی» و «ک» فارسی تبدیل می‌شوند. چیز دیگری تغییر نمی‌کند.',

  glass_appearance: 'شیشهٔ صفحهٔ خانه', glass_regular: 'مات', glass_clear: 'شفاف',
  settings_title: 'تنظیمات', settings_intro: 'تغییرات به‌صورت خودکار روی این دستگاه ذخیره می‌شوند.',
  settings_ui_language: 'زبان رابط', settings_ui_language_note: 'کل رابط، از جمله جهت خواندن آن، تغییر می‌کند.',
  settings_font: 'فونت فارسی', settings_font_note: 'به‌صورت خودکار برای متن فارسی در رابط و در متن‌ها استفاده می‌شود. متن انگلیسی فونت خودش را نگه می‌دارد.',
  settings_size: 'اندازه متن', settings_preview: 'پیش‌نمایش', preview_fa: 'سلام، این نمونه‌ای از متن فارسی است. ۱۲۳۴۵۶۷۸۹۰', preview_en: 'The quick brown fox jumps over the lazy dog. 1234567890',
  settings_auto_detect: 'هر بخش از متن جداگانه بررسی می‌شود: متن فارسی راست‌به‌چپ و با فونت فارسی، و متن انگلیسی چپ‌به‌راست نمایش داده می‌شود.',
  ai_title: 'اتصال هوش مصنوعی', ai_intro: 'برای خلاصه‌سازی و ترجمهٔ زیرنویس به کار می‌رود. تشخیص گفتار همیشه روی همین دستگاه می‌ماند.',
  ai_desktop_only: 'برای اتصال به هوش مصنوعی، برنامهٔ دسکتاپ بیان را باز کنید.',
  ai_provider: 'سرویس', ai_provider_ollama: 'Ollama (همین دستگاه)', ai_provider_lmstudio: 'LM Studio (همین دستگاه)', ai_provider_openrouter: 'OpenRouter', ai_provider_openai: 'OpenAI', ai_provider_custom: 'سفارشی',
  ai_base_url: 'نشانی سرور', ai_key: 'کلید API', ai_key_save: 'ذخیرهٔ کلید', ai_key_delete: 'حذف کلید',
  ai_key_saved: 'کلید در محل امن رمزهای سیستم ذخیره شده است.', ai_key_optional: 'سرور محلی معمولاً به کلید نیاز ندارد.', ai_key_missing: 'کلیدی ذخیره نشده است. کلید در محل امن رمزهای سیستم نگه داشته می‌شود.',
  ai_model: 'مدل', ai_model_note: 'از فهرست انتخاب کنید یا نام دقیق را بنویسید.', ai_models_load: 'دریافت مدل‌ها', ai_models_available: 'مدل‌های موجود', ai_models_none: 'مدلی پیدا نشد.',
  ai_notice: 'متن گفتار به این نشانی فرستاده می‌شود:', ai_confirm: 'اجازهٔ ارسال', ai_confirmed: 'مجاز', ai_consent_title: 'متن به اینترنت فرستاده شود؟',
  ai_test: 'آزمایش اتصال', ai_testing: 'در حال اتصال…', ai_test_ok: 'اتصال برقرار است و مدل پاسخ داد.',
  ai_error_offline: 'اتصال به سرور برقرار نشد. روشن بودن سرور و درستی نشانی را بررسی کنید.',
  ai_error_bad_key: 'سرویس کلید API را نپذیرفت. آن را در تنظیمات، بخش اتصال هوش مصنوعی بررسی کنید.',
  ai_error_no_credit: 'اعتبار حساب شما در این سرویس تمام شده است.',
  ai_error_rate_limited: 'سرویس تعداد درخواست‌ها را محدود کرده است. کمی صبر کنید و دوباره تلاش کنید.',
  ai_error_model_missing: 'این مدل در سرویس پیدا نشد. مدل دیگری در تنظیمات، بخش اتصال هوش مصنوعی انتخاب کنید.',
  ai_error_timed_out: 'پاسخ سرویس طول کشید. دوباره تلاش کنید یا مدل سریع‌تری انتخاب کنید.',
  ai_error_text_too_long: 'متن برای این مدل بلند است. مدلی با ظرفیت متن بیشتر انتخاب کنید.',
  ai_error_empty_reply: 'مدل متنی برنگرداند. دوباره تلاش کنید یا مدل دیگری انتخاب کنید.',
  ai_error_request_failed: 'پاسخ سرویس قابل استفاده نبود. نشانی سرور و مدل را بررسی کنید و دوباره تلاش کنید.',
  ai_error_not_configured: 'سرویس و مدل را در تنظیمات، بخش اتصال هوش مصنوعی انتخاب کنید.',
  ai_error_consent_required: 'اجازهٔ ارسال متن به این سرویس را در تنظیمات، بخش اتصال هوش مصنوعی بدهید.',
  ai_error_invalid_url: 'نشانی باید با https:// شروع شود. فقط localhost و 127.0.0.1 می‌توانند http:// داشته باشند.',
  ai_error_invalid_input: 'این مقدار درست نیست. آن را بررسی کنید و دوباره تلاش کنید.',
  ai_error_keychain_failed: 'دسترسی به محل امن رمزهای سیستم ممکن نشد. قفل آن را باز کنید یا کلید را دوباره ذخیره کنید.',
  ai_error_settings_failed: 'تنظیمات هوش مصنوعی روی این دستگاه ذخیره نشد.',
  summary_title: 'خلاصه', summary_template: 'نوع خلاصه', summary_short: 'خلاصهٔ کوتاه', summary_minutes: 'صورت‌جلسه', summary_actions: 'کارهای پیگیری', summary_call: 'خلاصهٔ تماس',
  summary_language: 'زبان خلاصه', summary_same: 'همان زبان متن', summary_start: 'خلاصه کن', summary_running: 'در حال خلاصه‌سازی…',
  summary_note: 'از نسخهٔ متنی استفاده می‌کند که بالاتر انتخاب شده است. متن بلند در چند درخواست فرستاده می‌شود. نتیجه را بررسی کنید؛ هوش مصنوعی ممکن است اشتباه کند.',
  summary_incomplete: 'این خلاصه ممکن است ناقص باشد.', summary_save: 'ذخیرهٔ Markdown', summary_open_settings: 'باز کردن تنظیمات',

  nav_history: 'تاریخچه', history_title: 'تاریخچه', history_intro: 'متن‌های ذخیره‌شدهٔ شما، فقط روی همین دستگاه.',
  history_setting: 'ذخیرهٔ تاریخچه', history_setting_note: 'متن‌های کامل‌شده را با زمان واژه‌ها، ویرایش‌ها و خلاصه روی همین دستگاه ذخیره می‌کند. صدا ذخیره نمی‌شود و متن ذخیره‌شده رمزگذاری نیست. با خاموش کردن آن، موارد ذخیره‌شده باقی می‌مانند.',
  history_off: 'تاریخچه خاموش است؛ متن‌های جدید و ویرایش‌ها ذخیره نمی‌شوند.', history_open_settings: 'باز کردن تنظیمات',
  history_search: 'جستجو در همهٔ متن‌ها', history_empty: 'متنی ذخیره نشده است', history_empty_on: 'هر متن پس از پایان ضبط یا پردازش فایل اینجا نمایش داده می‌شود.', history_none: 'متنی با این جستجو پیدا نشد.',
  history_live: 'ضبط میکروفون', history_system: 'صدای سیستم', history_file: 'فایل',
  history_edited: 'ویرایش‌شده', history_summarized: 'خلاصه دارد', history_date_unknown: 'تاریخ نامشخص', history_more: 'نمایش بیشتر',
  history_open: 'باز کردن', history_rename: 'تغییر نام', history_name: 'نام جدید', history_save_name: 'ذخیره', history_delete: 'حذف',
  history_delete_title: 'این متن حذف شود؟', history_delete_note: 'متن با ویرایش‌ها و خلاصه‌اش از تاریخچه حذف می‌شود. این کار قابل بازگشت نیست.',
  history_replace: 'با باز کردن متن ذخیره‌شده، متن فعلی که در تاریخچه ذخیره نشده است جایگزین می‌شود. پیش از ادامه خروجی بگیرید. ادامه می‌دهید؟',
  history_saved: 'در تاریخچه ذخیره شده است. ویرایش‌ها و خلاصه خودکار ذخیره می‌شوند.', history_paused: 'تاریخچه خاموش است؛ ویرایش‌های بعدی ذخیره نمی‌شوند.', history_retry: 'تلاش دوباره',
  history_no_audio: 'صدا در تاریخچه نگه داشته نمی‌شود؛ بنابراین پخش در دسترس نیست.',
  history_error_active: 'ابتدا تبدیل گفتار فعلی را تمام کنید.', history_error_invalid_input: 'این مقدار درست نیست. آن را بررسی کنید و دوباره تلاش کنید.',
  history_error_too_large: 'این متن برای ذخیره در تاریخچه خیلی بزرگ است. از آن خروجی بگیرید.', history_error_disabled: 'ابتدا تاریخچه را در تنظیمات روشن کنید.',
  history_error_not_found: 'این متن دیگر در تاریخچه نیست.',
  history_error_unsafe_location: 'مجوزها یا محتوای فایل یا پوشهٔ تاریخچه غیرمنتظره است؛ بیان آن را باز نکرد و تغییری در آن نداد.',
  history_error_newer_version: 'این تاریخچه با نسخهٔ جدیدتری از بیان ذخیره شده است. برای باز کردن آن بیان را به‌روزرسانی کنید.',
  history_error_busy: 'نسخهٔ دیگری از بیان در حال استفاده از تاریخچه است. آن را ببندید و دوباره تلاش کنید.',
  history_error_settings_failed: 'تنظیم تاریخچه روی این دستگاه ذخیره نشد.',
  history_error_storage_failed: 'خواندن یا ذخیرهٔ تاریخچه ممکن نشد. فضای خالی دیسک را بررسی کنید و دوباره تلاش کنید.',

  about_title: 'دربارهٔ بیان', about_body: 'تشخیص گفتار محلی با TinyASR. ساخته‌شده توسط whoisgray. تحت مجوز GNU GPL.',
  about_os: 'سیستم‌عامل', about_arch: 'معماری', about_cores: 'هسته‌های منطقی', about_ffmpeg: 'FFmpeg', about_fonts: 'فونت‌ها',
  about_fonts_value: 'وزیرمتن، استعداد، ساحل، شبنم، صمیم، پرستو، گندم، Noto Naskh Arabic، Inter و JetBrains Mono (مجوز SIL Open Font).',
}

const dictionaries: Record<Locale, Record<Key, string>> = { en, fa }

export const dir = computed(() => (settings.locale === 'fa' ? 'rtl' : 'ltr'))

export function t(key: Key): string {
  return dictionaries[settings.locale][key]
}

/** One decimal place at most, in the interface's digits. */
export function formatDecimal(value: number): string {
  return new Intl.NumberFormat(settings.locale === 'fa' ? 'fa-IR' : 'en-US', { maximumFractionDigits: 1 }).format(value)
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(settings.locale === 'fa' ? 'fa-IR' : 'en-US').format(value)
}

export function formatDate(ms: number): string {
  return new Intl.DateTimeFormat(settings.locale === 'fa' ? 'fa-IR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(ms)
}

import type { AsrStatus } from './store'

/** Localized status text. Raw error details from the backend stay in English. */
export function statusMessage(status: AsrStatus): string {
  if (status.code === 'desktop_only') return t('desktop_only')
  if (status.state === 'error') return status.message ? `${t('error_prefix')}: ${status.message}` : t('state_error')
  // The status chip already says "Recording" or "Ready"; only explain what is happening otherwise.
  if (status.code === 'recording' || status.code === 'done') return ''
  const key = `code_${status.code ?? ''}` as Key
  return key in en ? t(key) : ''
}

export function stateLabel(state: string): string {
  const key = `state_${state}` as Key
  return key in en ? t(key) : state
}
