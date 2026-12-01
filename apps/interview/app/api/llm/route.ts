import { chatJSON } from '../../../lib/mistral'
import { getSessionFromRequest, checkRateLimit } from '../../../lib/auth'

export const runtime = 'edge'
export const maxDuration = 60

export interface CheatsheetLLM {
  pitch: string
  qa: { round?: string; question: string; bullets: string[] }[]
  gaps: string[]
  askThem: string[]
}

export interface ReviewLLM {
  score: number
  band: 'Strong' | 'Developing' | 'Needs work'
  strengths: string[]
  improvements: string[]
  memory: { title: string; star: string; tags: string[] }[]
  improvedAnswers: { question: string; improved: string }[]
}

interface LlmRound {
  id: string
  name: string
  questions: { text: string; type?: string; link?: string }[]
}

const ROUND_SPEC = `Rounds in fixed order:
- r1 "Recruiter screen": motivation, pitch, why-this-company, readiness. 2 questions.
- r2 "Hiring manager deep-dive": ownership scope, past impact stories, working style. 3 questions.
- r3 craft round — name it by roleFamily (pm: "Product sense & execution", swe: "System design & tradeoffs", data: "Analytics & metrics thinking", design: "Craft & critique", generic: "Skills deep-dive"): grounded in THIS JD's actual scope/keywords. 3 questions.
- r4 "Bar raiser": failure, influence, curveball. 2 questions.

When roleFamily is "swe", include a "link" field on each r3 coding/system-design question pointing to a real LeetCode problem URL (e.g. https://leetcode.com/problems/two-sum/) that matches the question's difficulty and topic. Use only well-known LeetCode problems. For non-swe roles, omit "link".`

export async function POST(req: Request) {
  // Protect MISTRAL_API_KEY from drain — require valid session
  const session = await getSessionFromRequest(req)
  if (!session) {
    return Response.json({ ok: false, error: 'unauthorized — please sign in' }, { status: 401 })
  }
  if (!checkRateLimit(req, 30, 60_000)) {
    return Response.json({ ok: false, error: 'rate limited — try again in a minute' }, { status: 429 })
  }
  try {
    const body = await req.json()
    const task = body?.task

    if (task === 'questions') {
      const jd = String(body?.jd || '').slice(0, 6000)
      const role = String(body?.role || '')
      const selected: string[] = Array.isArray(body?.rounds) && body.rounds.length ? body.rounds : ['all']
      const data = await chatJSON<{ roleFamily?: string; rounds: LlmRound[] }>([
        {
          role: 'system',
          content: `You are a principal-level interviewer designing a complete interview loop tailored to one JD and candidate. Return ONLY JSON with shape {"roleFamily":"pm|swe|data|design|generic","rounds":[{"id":"r1","name":"...","questions":[{"text":"...","type":"behavioral|role|stretch","link":"https://leetcode.com/problems/..."}]}]}.\n${ROUND_SPEC}\nQuestions must reference the JD's real scope and keywords, ramp difficulty within each round, and never be generic filler. Only include the requested round ids.`,
        },
        {
          role: 'user',
          content: `Role: ${role}\nJob description:\n${jd}\n\nRequested rounds: ${selected.join(', ')}`,
        },
      ])
      const wanted = selected.includes('all') ? null : new Set(selected)
      const rounds = (data.rounds || [])
        .filter((r) => r?.id && Array.isArray(r.questions) && r.questions.length)
        .filter((r) => !wanted || wanted.has(r.id))
        .map((r) => ({
          id: r.id,
          name: r.name || 'Interview round',
          questions: r.questions.filter((qq) => qq?.text).map((qq, i) => ({ id: `${r.id}_q${i + 1}`, text: qq.text, type: qq.type || 'role', link: qq.link || undefined })),
        }))
      if (!rounds.length) throw new Error('empty')
      return Response.json({ ok: true, roleFamily: data.roleFamily || 'generic', rounds })
    }

    if (task === 'cheatsheet') {
      const role = String(body?.role || '')
      const jd = String(body?.jd || '').slice(0, 4000)
      const qa = Array.isArray(body?.qa) ? body.qa.slice(0, 14) : []
      const data = await chatJSON<CheatsheetLLM>([
        {
          role: 'system',
          content: `You are an elite interview coach. Return ONLY JSON with keys: "pitch" (30-second first-person pitch in the candidate's own voice, built strictly from their answers), "qa" (array of {question, bullets:[3-5 crisp talk-track bullets derived from THEIR answer, keep their real numbers/projects], round: echo the round name given in input}), "gaps" (weak or missing areas to patch before the interview), "askThem" (3 smart questions tailored to this JD). Never invent employers, projects or metrics not present in the transcript.`,
        },
        {
          role: 'user',
          content: `Role: ${role}\nJD summary:\n${jd}\n\nCandidate transcript:\n${JSON.stringify(qa)}`,
        },
      ])
      return Response.json({ ok: true, cheatsheet: data })
    }

    if (task === 'followUp') {
      const jd = String(body?.jd || '').slice(0, 4000)
      const roundName = String(body?.roundName || '')
      const question = String(body?.question || '')
      const answer = String(body?.answer || '')
      const questionNum = Number(body?.questionNum || 1)
      const data = await chatJSON<{ text: string; type: string }>([
        {
          role: 'system',
          content: `You are a principal-level interviewer conducting a live interview. The candidate just answered a question. Generate the NEXT follow-up question based on their answer. Return ONLY JSON: {"text":"...","type":"behavioral|role|stretch"}.

Rules:
- Probe deeper into weaknesses, vague claims, or missing metrics in their answer.
- If the answer was strong, challenge them with a harder variant or a "what if" scenario.
- Never repeat the same question. Never ask something they already answered.
- Keep it conversational — this is a dialogue, not an interrogation.
- The goal is to score the candidate: probe for depth, specificity, and self-awareness.
- For role/case rounds, push for concrete numbers, tradeoffs, and edge cases.
- For behavioral rounds, use the STAR method: dig into Situation, Task, Action, Result.
- If the answer was empty/skipped, ask the original question from a different angle.`,
        },
        {
          role: 'user',
          content: `JD summary:\n${jd}\n\nRound: ${roundName}\nQuestion ${questionNum}: ${question}\nCandidate answer: ${answer || '(skipped)'}\n\nGenerate the next follow-up question.`,
        },
      ])
      return Response.json({ ok: true, followUp: data })
    }

    if (task === 'review') {
      const role = String(body?.role || '')
      const jd = String(body?.jd || '').slice(0, 4000)
      const qa = Array.isArray(body?.qa) ? body.qa.slice(0, 16) : []
      const notes = String(body?.notes || '')
      const stories = Array.isArray(body?.stories) ? body.stories.slice(0, 12) : []
      const data = await chatJSON<ReviewLLM>([
        {
          role: 'system',
          content: `You are an elite interview coach reviewing a completed mock interview. Return ONLY JSON with keys:
- "score": integer 0-100 (be honest, calibrate against a strong senior bar)
- "band": one of "Strong" | "Developing" | "Needs work"
- "strengths": 3-5 crisp bullets grounded in THEIR actual answers
- "improvements": 3-5 specific, actionable things to improve before the real interview
- "memory": 2-4 STAR stories derived from THEIR answers, each {title, star (2-3 sentences, keep their real numbers/projects), tags:[2-3 short keywords]}
- "improvedAnswers": for each answered question, an improved version {question, improved} that adds metrics, specifics, and clear structure (STAR/structured) using the collective context of the JD, all their answers, and their existing stories
Never invent employers, projects, or metrics not present in the transcript. If an answer was skipped, mark improved as "Skipped — prepare a structured answer.".
If the candidate has existing stories, reuse similar ones to strengthen answers instead of inventing new ones.`,
        },
        {
          role: 'user',
          content: `Role: ${role}\nJD summary:\n${jd}\n\nCandidate transcript:\n${JSON.stringify(qa)}\n\nSelf-reflection notes:\n${notes || '(none)'}\n\nExisting stories:\n${stories.length ? JSON.stringify(stories) : '(none)'}\n\nProduce the review.`,
        },
      ])
      return Response.json({ ok: true, review: data })
    }

    if (task === 'refine') {
      const role = String(body?.role || '')
      const jd = String(body?.jd || '').slice(0, 3000)
      const question = String(body?.question || '')
      const current = String(body?.current || '')
      const message = String(body?.message || '')
      const stories = Array.isArray(body?.stories) ? body.stories.slice(0, 12) : []
      const data = await chatJSON<{ improved: string }>([
        {
          role: 'system',
          content: `You are an interview coach helping a candidate improve ONE answer. Return ONLY JSON {"improved":"..."}. Apply the user's request to the current answer (shorten, add metrics, restructure, change tone, fix vagueness). Stay truthful — never invent employers, projects, or numbers not already implied by the context. Use the JD, role, and the candidate's existing stories for grounding. Reuse similar stories where relevant instead of inventing.`,
        },
        {
          role: 'user',
          content: `Role: ${role}\nJD summary:\n${jd}\n\nQuestion: ${question}\nCurrent answer:\n${current}\n\nUser request: ${message}\n\nExisting stories:\n${stories.length ? JSON.stringify(stories) : '(none)'}\n\nReturn the improved answer.`,
        },
      ])
      return Response.json({ ok: true, improved: data?.improved || current })
    }

    return Response.json({ ok: false, error: 'unknown task' }, { status: 400 })
  } catch (e: any) {
    return Response.json({ ok: false, error: e?.message || 'llm failed' }, { status: 502 })
  }
}
