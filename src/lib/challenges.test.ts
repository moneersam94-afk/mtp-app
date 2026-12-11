import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  challengeTemplates,
  countedTemplates,
  demoTemplates,
  isDemoTemplate,
  percentTemplates,
  readDemoHold,
  templatePlace,
} from './challenges';

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations/20261231200000_demo_challenges.sql'),
  'utf8',
);

describe('challenge templates', () => {
  it('match the templates the database accepts', () => {
    const check = /challenge_tasks_template_check check \(template in\s*\(([^)]*)\)\)/.exec(
      migration,
    );
    const accepted = [...(check?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...accepted].sort()).toEqual([...challengeTemplates].sort());
  });

  it('keep demo tasks apart, each with a place in the demo', () => {
    expect(demoTemplates).toHaveLength(5);
    for (const template of demoTemplates) {
      expect(isDemoTemplate(template)).toBe(true);
      expect(templatePlace[template]).toMatch(/^\/demo\//);
    }
    expect(isDemoTemplate('auto_participation_on')).toBe(false);
  });

  it('count everything but the competition switch, the return in percent', () => {
    expect(countedTemplates).not.toContain('competition_joined');
    expect(countedTemplates).toContain('demo_return_min');
    expect(percentTemplates).toEqual(['demo_return_min']);
  });
});

describe('readDemoHold', () => {
  it('reads whole minutes', () => {
    expect(readDemoHold({ hold_minutes: 5 })).toBe(5);
  });
  it('is null until the admin sets it, or for anything else', () => {
    expect(readDemoHold({ hold_minutes: null })).toBeNull();
    expect(readDemoHold(null)).toBeNull();
    expect(readDemoHold({ hold_minutes: 1.5 })).toBeNull();
    expect(readDemoHold({ hold_minutes: '5' })).toBeNull();
  });
});
