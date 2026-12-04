'use client'

import { useEffect, useRef } from 'react'

interface VoiceAnalyzerProps {
  analyser: AnalyserNode | null
  active: boolean
}

export default function VoiceAnalyzer({ analyser, active }: VoiceAnalyzerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animRef = useRef<number>(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !analyser || !active) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = rect.width * dpr
    canvas.height = rect.height * dpr
    ctx.scale(dpr, dpr)

    const bufLen = analyser.frequencyBinCount
    const data = new Uint8Array(bufLen)

    const draw = () => {
      analyser.getByteFrequencyData(data)
      ctx.clearRect(0, 0, rect.width, rect.height)
      const bars = 48
      const gap = 3
      const barW = (rect.width - gap * (bars - 1)) / bars
      const step = Math.floor(bufLen / bars)

      for (let i = 0; i < bars; i++) {
        const val = (data[i * step] || 0) / 255
        const h = Math.max(3, val * rect.height * 0.85)
        const x = i * (barW + gap)
        const y = rect.height - h

        const grad = ctx.createLinearGradient(x, y, x, rect.height)
        grad.addColorStop(0, `rgba(99,102,241,${0.4 + val * 0.6})`)
        grad.addColorStop(1, `rgba(34,211,238,${0.2 + val * 0.4})`)
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.roundRect(x, y, barW, h, 2)
        ctx.fill()
      }
      animRef.current = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(animRef.current)
  }, [analyser, active])

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-[48px]"
      style={{ opacity: active ? 1 : 0.3 }}
    />
  )
}
