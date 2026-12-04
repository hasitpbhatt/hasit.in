'use client'

import { useEffect, useRef } from 'react'

interface OrbProps {
  state: 'idle' | 'speaking' | 'listening'
  analyserData?: Uint8Array | null
}

export default function Orb({ state, analyserData }: OrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animRef = useRef<number>(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const size = 200
    canvas.width = size * 2
    canvas.height = size * 2
    ctx.scale(2, 2)

    const draw = () => {
      ctx.clearRect(0, 0, size, size)
      const cx = size / 2
      const cy = size / 2
      const baseR = 40

      // Outer glow
      const glow = ctx.createRadialGradient(cx, cy, baseR * 0.5, cx, cy, baseR * 2.5)
      const glowAlpha = state === 'speaking' ? 0.2 : state === 'listening' ? 0.12 : 0.06
      glow.addColorStop(0, `rgba(99,102,241,${glowAlpha})`)
      glow.addColorStop(1, 'rgba(99,102,241,0)')
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, size, size)

      // Analyser ring (listening)
      if (state === 'listening' && analyserData) {
        const barCount = 64
        const step = Math.floor(analyserData.length / barCount)
        for (let i = 0; i < barCount; i++) {
          const val = (analyserData[i * step] || 0) / 255
          const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2
          const innerR = baseR + 8
          const barH = val * 28 + 2
          const x1 = cx + Math.cos(angle) * innerR
          const y1 = cy + Math.sin(angle) * innerR
          const x2 = cx + Math.cos(angle) * (innerR + barH)
          const y2 = cy + Math.sin(angle) * (innerR + barH)
          ctx.beginPath()
          ctx.moveTo(x1, y1)
          ctx.lineTo(x2, y2)
          ctx.strokeStyle = `rgba(99,102,241,${0.3 + val * 0.5})`
          ctx.lineWidth = 2.5
          ctx.lineCap = 'round'
          ctx.stroke()
        }
      }

      // Speaking ring animation
      if (state === 'speaking') {
        const t = Date.now() / 1000
        for (let r = 0; r < 3; r++) {
          const phase = (t * 0.8 + r * 0.33) % 1
          const ringR = baseR + 10 + phase * 35
          const alpha = (1 - phase) * 0.3
          ctx.beginPath()
          ctx.arc(cx, cy, ringR, 0, Math.PI * 2)
          ctx.strokeStyle = `rgba(99,102,241,${alpha})`
          ctx.lineWidth = 1.5
          ctx.stroke()
        }
      }

      // Core orb
      const pulse = Math.sin(Date.now() / 600) * 0.04 + 1
      const r = baseR * (state === 'idle' ? pulse : 1)
      const grad = ctx.createRadialGradient(cx - 8, cy - 8, 0, cx, cy, r)
      grad.addColorStop(0, '#818cf8')
      grad.addColorStop(0.5, '#6366f1')
      grad.addColorStop(1, '#4f46e5')
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fillStyle = grad
      ctx.fill()

      // Inner highlight
      const hl = ctx.createRadialGradient(cx - 10, cy - 12, 0, cx, cy, r * 0.7)
      hl.addColorStop(0, 'rgba(255,255,255,0.25)')
      hl.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.beginPath()
      ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2)
      ctx.fillStyle = hl
      ctx.fill()

      animRef.current = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(animRef.current)
  }, [state, analyserData])

  return (
    <canvas
      ref={canvasRef}
      className="w-[200px] h-[200px]"
      style={{ filter: 'blur(0.3px)' }}
    />
  )
}
