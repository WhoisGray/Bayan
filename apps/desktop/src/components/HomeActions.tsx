import { Button } from 'glisse'

export function HomeActions({ live, file, onLive, onFile }: {
  live: string; file: string; onLive: () => void; onFile: () => void
}) {
  return <div className="home-actions" data-theme="dark">
    <Button variant="filled" onClick={onLive}>{live}</Button>
    <Button variant="filled" tint="#21534b" onClick={onFile}>{file}</Button>
  </div>
}
