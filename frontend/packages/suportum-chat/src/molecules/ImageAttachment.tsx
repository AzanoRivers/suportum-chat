import { useCallback, useRef, useState } from 'react'
import { getBaseUrl } from '../lib/config'
import { ImageLightbox } from './ImageLightbox'

interface ImageAttachmentProps {
  url: string
  width: number
  height: number
  caption?: string
}

export function ImageAttachment({ url: rawUrl, width, height, caption }: ImageAttachmentProps) {
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const thumbRef = useRef<HTMLImageElement>(null)
  // El backend devuelve /uploads/...: relativo al API, no al sitio que embebe el widget.
  const url = rawUrl.startsWith('/') ? `${getBaseUrl()}${rawUrl}` : rawUrl

  const getOrigin = useCallback(() => thumbRef.current?.getBoundingClientRect() ?? null, [])
  const handleClosed = useCallback(() => setLightboxOpen(false), [])

  const thumbClass = [
    'msg-attachment-img',
    'max-w-60 max-h-50 object-cover rounded-sm cursor-pointer mt-1 block',
    lightboxOpen ? 'msg-attachment-img--hidden' : '',
  ].filter(Boolean).join(' ')

  return (
    <>
      <img
        ref={thumbRef}
        src={url}
        width={width}
        height={height}
        alt=""
        loading="lazy"
        className={thumbClass}
        onClick={() => setLightboxOpen(true)}
      />

      {lightboxOpen && (
        <ImageLightbox url={url} caption={caption} getOrigin={getOrigin} onClosed={handleClosed} />
      )}
    </>
  )
}
