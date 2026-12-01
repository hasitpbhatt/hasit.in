export interface Question {
  id: string
  text: string
  type: 'behavioral' | 'role' | 'stretch'
  link?: string
}

export interface Round {
  id: string
  name: string
  questions: Question[]
  followUps?: string[]
}

export const ROUND_DEFS: { id: string; label: string; name: string }[] = [
  { id: 'r1', label: 'Recruiter', name: 'Recruiter screen' },
  { id: 'r2', label: 'Hiring mgr', name: 'Hiring manager deep-dive' },
  { id: 'r3', label: 'Craft/case', name: 'Craft & case round' },
  { id: 'r4', label: 'Bar raiser', name: 'Bar raiser' },
]

const q = (id: string, text: string, type: Question['type'], link?: string): Question => ({ id, text, type, link })

function fullFallback(): Round[] {
  return [
    {
      id: 'r1',
      name: ROUND_DEFS[0].name,
      questions: [
        q('r1_q1', 'Tell me about yourself.', 'behavioral'),
        q('r1_q2', 'Why this role, and why at a company doing this work?', 'behavioral'),
        q('r1_q3', 'What does your typical week look like right now?', 'behavioral'),
      ],
      followUps: [
        'Can you be more specific about the metrics or outcomes?',
        'What was the hardest part of that?',
        'How did your team size affect how you approached that?',
        'What would you do differently if you had to do it again?',
      ],
    },
    {
      id: 'r2',
      name: ROUND_DEFS[1].name,
      questions: [
        q('r2_q1', 'Tell me about the largest scope you owned end-to-end. What was your specific contribution?', 'behavioral'),
        q('r2_q2', 'Describe a conflict with a stakeholder and how you resolved it.', 'behavioral'),
        q('r2_q3', 'Tell me about a time you influenced a decision without formal authority.', 'behavioral'),
        q('r2_q4', 'Walk me through a project where you had to cut scope to ship on time.', 'behavioral'),
      ],
      followUps: [
        'How did you measure the impact of that decision?',
        'Who disagreed with you, and how did you handle it?',
        'What would you do differently with the benefit of hindsight?',
        'How did you get buy-in from leadership?',
        'What was the biggest risk you took on that project?',
      ],
    },
    {
      id: 'r3',
      name: ROUND_DEFS[2].name,
      questions: [
        q('r3_q1', 'Walk me through how you would improve the core product in this role by 10x. Where do you start?', 'role'),
        q('r3_q2', 'What metric would you own first here, and how would you move it in 90 days?', 'role'),
        q('r3_q3', 'Describe a hard tradeoff you made with incomplete information. What did you cut?', 'stretch'),
        q('r3_q4', 'If you had unlimited engineering resources for one quarter, what would you build?', 'role'),
      ],
      followUps: [
        'How would you validate that assumption before committing?',
        'What are the second-order effects of that change?',
        'How would you roll that out to 1% of users first?',
        'What data would change your mind on that approach?',
        'Who are the stakeholders who would push back, and on what?',
      ],
    },
    {
      id: 'r4',
      name: ROUND_DEFS[3].name,
      questions: [
        q('r4_q1', 'Tell me about your most expensive failure. What did it cost, what changed after?', 'stretch'),
        q('r4_q2', 'What is a real weakness teammates have called out, and what are you doing about it?', 'behavioral'),
        q('r4_q3', 'Describe a time you had to make a call that was unpopular but correct.', 'stretch'),
      ],
      followUps: [
        'How did you know you were right when others disagreed?',
        'What would have happened if you were wrong?',
        'How did the team dynamic change after that?',
        'What safeguards did you put in place to prevent it from happening again?',
      ],
    },
  ]
}

/** SWE-specific fallback with LeetCode links for the craft round. */
function sweCraftFallback(): Round {
  return {
    id: 'r3',
    name: 'System design & coding',
    questions: [
      q('r3_q1', 'Design a rate limiter for a high-traffic API. What data structures and algorithms would you use?', 'role', 'https://leetcode.com/problems/lru-cache/'),
      q('r3_q2', 'Given a stream of events, how would you detect anomalies in real-time? Walk me through your approach.', 'role', 'https://leetcode.com/problems/top-k-frequent-elements/'),
      q('r3_q3', 'How would you design a distributed task scheduler that handles millions of jobs per day?', 'stretch', 'https://leetcode.com/problems/lru-cache/'),
      q('r3_q4', 'You need to implement autocomplete for a search bar with 100M suggestions. What is your approach?', 'role', 'https://leetcode.com/problems/implement-trie-prefix-tree/'),
    ],
    followUps: [
      'What is the time and space complexity of that approach?',
      'How would this scale if we went from 1K to 100M requests per second?',
      'Can you think of a case where that algorithm breaks down?',
      'How would you test this in production without affecting users?',
      'What edge cases did you miss?',
      'How would you optimize the memory usage?',
    ],
  }
}

/** Data-specific fallback. */
function dataCraftFallback(): Round {
  return {
    id: 'r3',
    name: 'Analytics & metrics thinking',
    questions: [
      q('r3_q1', 'You notice a 15% drop in conversion rate overnight. Walk me through your investigation.', 'role'),
      q('r3_q2', 'How would you design an A/B test for a new feature that might only affect power users?', 'role'),
      q('r3_q3', 'A PM asks you to build a dashboard. What questions do you ask before writing any SQL?', 'role'),
      q('r3_q4', 'What is the difference between causation and correlation in the context of product metrics?', 'stretch'),
    ],
    followUps: [
      'What would you check first — data pipeline, user behavior, or external factors?',
      'How do you handle sample size issues in your test?',
      'What if the stakeholder disagrees with your methodology?',
      'How would you communicate this to a non-technical audience?',
      'What other metrics might be correlated with this drop?',
    ],
  }
}

/** PM-specific fallback. */
function pmCraftFallback(): Round {
  return {
    id: 'r3',
    name: 'Product sense & execution',
    questions: [
      q('r3_q1', 'How would you improve the onboarding experience for this product? Where do you start?', 'role'),
      q('r3_q2', 'You have 3 feature requests and 1 engineering sprint. How do you prioritize?', 'role'),
      q('r3_q3', 'Describe a product you think is poorly designed. How would you fix it?', 'stretch'),
      q('r3_q4', 'If you could only track one metric for the next quarter, what would it be and why?', 'role'),
    ],
    followUps: [
      'How would you validate that prioritization with data?',
      'What assumptions are you making about the user?',
      'How would you communicate the trade-offs to stakeholders?',
      'What would you cut if the timeline was halved?',
      'How do you know when a feature is "done"?',
    ],
  }
}

export function getCraftFallback(roleFamily: string): Round {
  switch (roleFamily) {
    case 'swe': return sweCraftFallback()
    case 'data': return dataCraftFallback()
    case 'pm': return pmCraftFallback()
    default: return fullFallback().find((r) => r.id === 'r3')!
  }
}

export function organizeFallback(selectedRounds?: string[], roleFamily?: string): Round[] {
  const all = fullFallback()
  const craft = getCraftFallback(roleFamily || 'generic')
  const withCraft = all.map((r) => r.id === 'r3' ? craft : r)
  if (!selectedRounds || selectedRounds.includes('all')) return withCraft
  return withCraft.filter((r) => selectedRounds.includes(r.id))
}

export function buildSessionQuestions(jdText: string): Question[] {
  return organizeFallback().flatMap((r) => r.questions)
}
