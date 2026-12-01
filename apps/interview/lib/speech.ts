export function getSR(): any | null {
  if (typeof window === 'undefined') return null
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null
}

export function ttsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

export function sttSupported(): boolean {
  return getSR() !== null
}

export function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices()
  return (
    voices.find((v) => /Google UK English Male|Google US English|Natural|Samantha|Daniel/i.test(v.name)) ||
    voices[0] ||
    null
  )
}

export interface SpeakOpts {
  rate?: number
  onstart?: () => void
  onend?: () => void
}

export function speak(text: string, opts: SpeakOpts = {}): SpeechSynthesisUtterance | null {
  if (!ttsSupported()) return null
  const synth = window.speechSynthesis
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.rate = opts.rate ?? 0.95
  const voice = pickVoice()
  if (voice) u.voice = voice
  u.onstart = () => opts.onstart?.()
  u.onend = () => opts.onend?.()
  synth.speak(u)
  return u
}

export function stopSpeaking() {
  if (ttsSupported()) window.speechSynthesis.cancel()
}
