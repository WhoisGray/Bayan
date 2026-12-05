import { displaySegmentText, type DisplayProjection } from '../../../packages/transcript-utils/projection.ts'

const normalize = (text: string) => text.normalize('NFC').toLowerCase()

/** Build once per immutable projection; queries still return the original segments. */
export function createProjectionSearch(projection: DisplayProjection) {
  let texts: string[] | undefined
  return (query: string) => {
    const needle = normalize(query.trim())
    if (!needle) return []
    texts ??= projection.segments.map(segment => normalize(displaySegmentText(segment)))
    return projection.segments.filter((_, index) => texts![index].includes(needle))
  }
}

/** Search the exact displayed version, returning matching segments in transcript order. */
export function searchProjection(projection: DisplayProjection, query: string) {
  const needle = query.trim().normalize('NFC').toLowerCase()
  if (!needle) return []
  return projection.segments.filter(segment => displaySegmentText(segment).normalize('NFC').toLowerCase().includes(needle))
}
