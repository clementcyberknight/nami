import type { RevenueBand, TeamSizeBand } from '@pos/shared/onboarding';

export interface BandOption<T extends string> {
  readonly value: T;
  readonly title: string;
  readonly description: string;
  readonly shortLabel: string;
}

export const REVENUE_OPTIONS: readonly BandOption<RevenueBand>[] = [
  {
    value: 'UNDER_15K',
    title: 'Under $15k / mo',
    description: 'Café, pop-up, or newly launched spot',
    shortLabel: 'Under $15k/mo',
  },
  {
    value: '15K_TO_50K',
    title: '$15k – $50k / mo',
    description: 'Neighborhood restaurant with steady daily rush',
    shortLabel: '$15k–$50k/mo',
  },
  {
    value: '50K_TO_150K',
    title: '$50k – $150k / mo',
    description: 'High-volume kitchen handling 300–1k orders/day',
    shortLabel: '$50k–$150k/mo',
  },
  {
    value: 'OVER_150K',
    title: '$150k+ / mo',
    description: 'Busy multi-shift venue or flagship location',
    shortLabel: '$150k+/mo',
  },
];

export const TEAM_SIZE_OPTIONS: readonly BandOption<TeamSizeBand>[] = [
  {
    value: 'SOLO',
    title: 'Just me (1)',
    description: 'Owner-operator running counter & prep',
    shortLabel: '1 person',
  },
  {
    value: 'SMALL_2_5',
    title: '2 – 5 people',
    description: 'Tight-knit front-of-house and line crew',
    shortLabel: '2–5 team',
  },
  {
    value: 'GROWING_6_15',
    title: '6 – 15 people',
    description: 'Dedicated shifts with handoff notes & prep',
    shortLabel: '6–15 team',
  },
  {
    value: 'LARGE_16_PLUS',
    title: '16+ people',
    description: 'Full restaurant staff across multiple shifts',
    shortLabel: '16+ team',
  },
];

export function formatRevenueBand(band: RevenueBand): string {
  return REVENUE_OPTIONS.find((option) => option.value === band)?.shortLabel ?? band;
}

export function formatTeamSizeBand(band: TeamSizeBand): string {
  return TEAM_SIZE_OPTIONS.find((option) => option.value === band)?.shortLabel ?? band;
}
