/** Pixel-art streak flame, drawn as paths so it needs no image asset. */
export function Flame({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 10 12" shapeRendering="crispEdges" aria-hidden focusable="false">
      <path fill="#ff5a1f" d="M4 0h2v2h1v2h1v1h1v4h-1v2h-1v1H3v-1H2V9H1V5h1V4h1V2h1z" />
      <path fill="#ffd23f" d="M4 5h2v1h1v3h-1v1H4V9H3V6h1z" />
    </svg>
  )
}
