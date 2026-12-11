import { describe, expect, it } from 'vitest';

import {
  competitionParam,
  returnText,
  shownCompetition,
  tradableCompetition,
  type CompetitionView,
} from './competitions';

const competition = (id: number, phase: string, joined = false) =>
  ({ id, phase, joined }) as CompetitionView;

describe('shownCompetition', () => {
  it('shows the running one before the next and the last', () => {
    expect(
      shownCompetition([
        competition(1, 'final'),
        competition(2, 'upcoming'),
        competition(3, 'running'),
      ])?.id,
    ).toBe(3);
    expect(shownCompetition([competition(1, 'final'), competition(2, 'upcoming')])?.id).toBe(2);
    expect(shownCompetition([competition(1, 'review')])?.id).toBe(1);
    expect(shownCompetition([])).toBeNull();
  });
});

describe('tradableCompetition', () => {
  it('is only a running competition the person joined', () => {
    expect(tradableCompetition([competition(1, 'running')])).toBeNull();
    expect(tradableCompetition([competition(1, 'upcoming', true)])).toBeNull();
    expect(tradableCompetition([competition(1, 'running', true)])?.id).toBe(1);
  });
});

describe('returnText', () => {
  it.each([
    ['12.50', '+12.5'],
    ['-3.00', '−3'],
    ['0.00', '0'],
    [null, '—'],
    ['1e3', '—'],
  ] as const)('%s reads %s', (value, expected) => {
    expect(returnText(value)).toBe(expected);
  });
});

describe('competitionParam', () => {
  it.each([
    ['12', 12],
    ['0', null],
    ['-1', null],
    ['1.5', null],
    [undefined, null],
    [['3'], null],
  ] as const)('%j is %s', (value, expected) => {
    expect(competitionParam(value)).toBe(expected);
  });
});
