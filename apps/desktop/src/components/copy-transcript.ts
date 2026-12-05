// Resolve the current transcript inside the error boundary: projection/export can fail too.
export async function copyTranscript(
  text: () => string,
  write: (text: string) => Promise<void>,
): Promise<boolean> {
  try {
    await write(text())
    return true
  } catch {
    return false
  }
}
