import { Button } from 'glisse'

export function HomeActions({ live, file, onLive, onFile }: {
  live: string; file: string; onLive: () => void; onFile: () => void
}) {
  return <div className="home-actions" data-theme="dark">
    <Button variant="filled" onClick={onLive}>{live}</Button>
    <Button onClick={onFile}>{file}</Button>
  </div>
}
