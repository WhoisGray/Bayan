/** Formatting is deterministic and never performs semantic rewriting. */
export interface NormalizationOptions {
  mode: 'general' | 'chat' | 'formal' | 'developer'
  digits: 'preserve' | 'persian' | 'english'
}

export const NORMALIZATION_VERSION = 1

// Opaque spans are kept byte-for-byte: punctuation and numbers in these often carry meaning.
const TECHNICAL = /(`[^`\n]*`|https?:\/\/[^\s<>]+|www\.[^\s<>]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:\.{0,2}\/|~\/|[A-Za-z]:\\)[^\s]+|\b[A-Za-z][\w-]*[._][\w.-]+\b)/g
const COMMAND = /^\s*(?:\$\s*)?(?:npm|npx|pnpm|yarn|bun|git|cargo|rustc|node|python\d*|pip|docker|kubectl|brew|sudo|cd|ls|cat|curl|wget)\s+\S/m
// Treat code-like lines as opaque; this errs on the side of leaving prose unchanged.
const CODE_LINE = /(?:^\s*(?:const|let|var|function|class|import|export|return|def|from|if|for|while)\b.*(?:[=({:;]|\bimport\b)|(?:^|\s)[A-Za-z_$][\w.$\[\]]*\s*(?:=|\+=|-=|=>)\s*\S|^\s*[{}[\]]\s*;?\s*$)/

function normalizePlain(text: string, options: NormalizationOptions): string {
  let result = text.normalize('NFC').replace(/ي/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/([\u0600-\u06ff]) *\u200c *([\u0600-\u06ff])/g, '$1\u200c$2')
    .replace(/ +([,،;؛!?؟])/g, '$1')
    .replace(/([,،;؛!?؟])(?=[\p{L}])/gu, '$1 ')
    .replace(/([.!?؟])(?=[A-Za-z])/g, '$1 ')

  if (options.digits === 'persian') {
    result = result.replace(/[0-9٠-٩]/g, digit => String.fromCharCode(0x06f0 + (digit >= '0' && digit <= '9' ? digit.charCodeAt(0) - 0x30 : digit.charCodeAt(0) - 0x0660)))
  } else if (options.digits === 'english') {
    result = result.replace(/[۰-۹٠-٩]/g, digit => String.fromCharCode(0x30 + (digit.charCodeAt(0) >= 0x06f0 ? digit.charCodeAt(0) - 0x06f0 : digit.charCodeAt(0) - 0x0660)))
  }

  if (options.mode !== 'developer') {
    // A standalone lowercase pronoun is safe to capitalize; arbitrary names are not.
    result = result.replace(/(^|[^\p{L}\p{N}_])i(?=$|[^\p{L}\p{N}_])/gu, '$1I')
  }
  return result
}

export function normalizeText(text: string, options: NormalizationOptions): string {
  // Preserve command lines as a whole, including flags and spacing.
  return text.split(/(\r?\n)/).map(line => {
    if (line === '\n' || line === '\r\n' || COMMAND.test(line) || CODE_LINE.test(line)) return line
    return line.split(TECHNICAL).map((part, index) => index % 2 ? part : normalizePlain(part, options)).join('')
  }).join('')
}
