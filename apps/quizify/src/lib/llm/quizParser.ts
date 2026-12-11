import { ParseError } from './errors';
import { extractBalanced } from './extractBalanced';
import type { QuizFormat } from '@/shared/types';
import type { QuizItem } from './contentParser';

const VALID_FORMATS: QuizFormat[] = [
  'multipleChoice',
  'trueFalse',
  'shortAnswer',
  'freeText',
  'fillBlank',
  'ordering',
];

function parseQuizItem(raw: unknown, index: number): QuizItem {
  if (!raw || typeof raw !== 'object') throw new ParseError(`Quiz ${index} is not an object`);
  const item = raw as Record<string, unknown>;
  if (!VALID_FORMATS.includes(item.format as QuizFormat)) {
    throw new ParseError(`Quiz ${index}: invalid format "${String(item.format)}"`);
  }
  if (typeof item.prompt !== 'string')
    throw new ParseError(`Quiz ${index}: missing or invalid "prompt"`);
  if (typeof item.correctAnswer !== 'string')
    throw new ParseError(`Quiz ${index}: missing or invalid "correctAnswer"`);
  if (typeof item.rationale !== 'string')
    throw new ParseError(`Quiz ${index}: missing or invalid "rationale"`);

  return {
    format: item.format as QuizFormat,
    prompt: item.prompt,
    options: Array.isArray(item.options) ? (item.options as string[]) : undefined,
    blankedSentence: typeof item.blankedSentence === 'string' ? item.blankedSentence : undefined,
    items: Array.isArray(item.items) ? (item.items as string[]) : undefined,
    correctAnswer: item.correctAnswer,
    acceptableAnswers: Array.isArray(item.acceptableAnswers)
      ? (item.acceptableAnswers as string[])
      : undefined,
    rationale: item.rationale,
  };
}

export function parseQuizResponse(raw: string): QuizItem[] {
  let parsed: unknown;

  const match = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (match) {
    try {
      parsed = JSON.parse(match[1]);
    } catch {}
  }

  if (!parsed) {
    try {
      parsed = JSON.parse(raw);
    } catch {}
  }

  if (!parsed) {
    let startIdx = 0;
    while ((startIdx = raw.indexOf('[', startIdx)) !== -1) {
      const extracted = extractBalanced(raw.slice(startIdx), '[', ']');
      if (extracted) {
        try {
          const p = JSON.parse(extracted);
          if (Array.isArray(p)) {
            parsed = p;
            break;
          }
        } catch {}
      }
      startIdx++;
    }
  }

  if (!parsed) {
    let startIdx = 0;
    while ((startIdx = raw.indexOf('{', startIdx)) !== -1) {
      const extracted = extractBalanced(raw.slice(startIdx), '{', '}');
      if (extracted) {
        try {
          const p = JSON.parse(extracted);
          if (Array.isArray(p)) {
            parsed = p;
            break;
          }
        } catch {}
      }
      startIdx++;
    }
  }

  // json_object response mode forces a top-level object, so a model that
  // follows the "return an array" prompt may wrap the array under one or more
  // keys ({"questions":[...]}, {"type":"json_object","content":[...]}) or
  // return a single quiz object. Search a few levels for a quiz-like array.
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const isQuizLike = (v: unknown): boolean =>
      !!v &&
      typeof v === 'object' &&
      ('format' in (v as Record<string, unknown>) || 'prompt' in (v as Record<string, unknown>));
    const findQuizArray = (v: unknown, depth: number): unknown[] | null => {
      if (Array.isArray(v)) {
        return v.length > 0 && isQuizLike(v[0]) ? v : null;
      }
      if (!v || typeof v !== 'object' || depth <= 0) return null;
      const record = v as Record<string, unknown>;
      const preferred = ['quizzes', 'questions', 'quiz', 'items', 'results', 'content'];
      for (const key of preferred) {
        const found = findQuizArray(record[key], depth - 1);
        if (found) return found;
      }
      for (const value of Object.values(record)) {
        const found = findQuizArray(value, depth - 1);
        if (found) return found;
      }
      return null;
    };
    if (isQuizLike(parsed)) {
      parsed = [parsed];
    } else {
      parsed = findQuizArray(parsed, 3) ?? parsed;
    }
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new ParseError('Could not extract valid quiz array from response');
  }

  const quizzes = parsed
    .map((item: unknown, i: number) => {
      try {
        return parseQuizItem(item, i);
      } catch (e) {
        console.warn('[quizParser] skipping malformed quiz item', i, e);
        return null;
      }
    })
    .filter((item): item is QuizItem => item !== null);

  if (quizzes.length === 0) {
    throw new ParseError('No valid quiz items after filtering');
  }

  return quizzes;
}
