import { escapeHtml } from './html.ts';

export interface TrxAuthorPageSection {
  heading: string;
  summary: string;
}

export interface TrxAuthorPage {
  slug: string;
  title: string;
  sections: readonly TrxAuthorPageSection[];
}

export const TRX_AUTHOR_PAGES: readonly TrxAuthorPage[] = [
  {
    slug: 'navalravikant',
    title: "Naval Ravikant's Rules for Life",
    sections: [
      {
        heading: 'Wealth Creation',
        summary: 'Build useful skills, create value for others, and favor patient ownership over short-term status.',
      },
      {
        heading: 'Happiness and Mindfulness',
        summary: 'Treat contentment as a practice: notice what drives desire, make room for quiet, and focus on the present.',
      },
      {
        heading: 'Personal Development',
        summary: 'Keep learning, take responsibility for your choices, and shape routines that support the life you want.',
      },
      {
        heading: 'Practical Wisdom',
        summary: 'Think independently, choose long-term relationships carefully, and spend attention on what you can influence.',
      },
    ],
  },
  {
    slug: 'jordanpeterson',
    title: "Jordan Peterson's 12 Rules for Life",
    sections: [
      {
        heading: 'Responsibility and Meaning',
        summary: 'A meaningful life grows from taking responsibility, telling the truth, and addressing problems before they compound.',
      },
      {
        heading: 'Order and Growth',
        summary: 'Balance structure with curiosity: build dependable habits while staying open to new ideas and experience.',
      },
    ],
  },
  {
    slug: 'stephencovey',
    title: "Stephen Covey's 7 Habits of Highly Effective People",
    sections: [
      {
        heading: 'Personal Effectiveness',
        summary: 'Start with your own choices, clarify what matters, and organize daily work around those priorities.',
      },
      {
        heading: 'Working with Others',
        summary: 'Listen to understand, look for outcomes that respect everyone involved, and keep learning from different perspectives.',
      },
    ],
  },
  {
    slug: 'charliemunger',
    title: 'Notes from Charlie Munger’s commencement speech',
    sections: [
      {
        heading: 'Clear Thinking',
        summary: 'Use ideas from multiple disciplines, look for incentives and consequences, and test decisions from more than one angle.',
      },
      {
        heading: 'Good Judgment',
        summary: 'Be patient, learn from mistakes, and avoid predictable traps such as overconfidence and motivated reasoning.',
      },
    ],
  },
  {
    slug: 'richardfeynman',
    title: 'Notes from Richard Feynman’s Philosophy',
    sections: [
      {
        heading: 'Curiosity and Evidence',
        summary: 'Follow questions wherever they lead, check explanations against evidence, and be willing to revise your view.',
      },
      {
        heading: 'Intellectual Honesty',
        summary: 'Make uncertainty visible, distinguish what you know from what you assume, and resist fooling yourself.',
      },
    ],
  },
  {
    slug: 'andrewhuberman',
    title: "Andrew Huberman's Five Essential Daily Habits",
    sections: [
      {
        heading: 'Daily Foundations',
        summary: 'Support well-being with consistent sleep routines, movement, time outdoors, focused work, and recovery.',
      },
      {
        heading: 'Consistency over Complexity',
        summary: 'Prefer sustainable routines you can repeat, and adapt them to your own needs rather than chasing every new trend.',
      },
    ],
  },
  {
    slug: 'daviddeutsch',
    title: 'Notes from David Deutsch’s work',
    sections: [
      {
        heading: 'Explanations and Knowledge',
        summary: 'Seek explanations that account for evidence, invite criticism, and can be improved when new problems appear.',
      },
      {
        heading: 'Optimism and Progress',
        summary: 'Treat difficult problems as solvable in principle, then make progress through creative ideas and careful criticism.',
      },
    ],
  },
];

export function getTrxAuthorPage(slug: string): TrxAuthorPage | null {
  return TRX_AUTHOR_PAGES.find((page) => page.slug === slug) ?? null;
}

export function getLegacyPageRedirect(url: URL): string | null {
  const slug = url.searchParams.get('p');
  if (!slug) return null;

  const destination = new URL(url);
  destination.pathname = `/p/${encodeURIComponent(slug)}`;
  destination.searchParams.delete('p');
  return destination.toString();
}

export function renderTrxAuthorPageContent(page: TrxAuthorPage): string {
  return page.sections
    .map(({ heading, summary }) => `<section><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(summary)}</p></section>`)
    .join('');
}
