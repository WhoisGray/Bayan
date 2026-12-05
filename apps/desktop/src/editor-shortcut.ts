// Keep the shortcut local to the editor and never interrupt text entry or IME.
export function isEditorSearchShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode' | 'defaultPrevented' | 'target'>): boolean {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey || event.ctrlKey === event.metaKey || event.key.toLowerCase() !== 'f') return false
  const target = event.target as (HTMLElement & { closest?: (selector: string) => Element | null }) | null
  if (target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return false
  return true
}
