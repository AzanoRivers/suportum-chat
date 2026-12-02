import type { RefObject } from 'react'

interface SparkLayerProps {
  canvasRef: RefObject<HTMLCanvasElement | null>
}

/** Lienzo unico de chispas: decorativo, cubre a su contenedor y nunca intercepta eventos (ver styles/molecules/spark-layer.css). */
export function SparkLayer({ canvasRef }: SparkLayerProps) {
  return <canvas ref={canvasRef} className="spark-layer" aria-hidden="true" />
}
