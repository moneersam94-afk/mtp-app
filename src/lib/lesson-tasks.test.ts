import { describe, expect, it } from 'vitest';

import {
  readAdminLessonTask,
  readLessonTask,
  taskHasSteps,
  taskPlace,
  taskValueForText,
  taskValueKind,
} from './lesson-tasks';

describe('lesson tasks', () => {
  it('knows what each template counts', () => {
    expect(taskValueKind('risk_max')).toBe('percent');
    expect(taskValueKind('reward_risk_min')).toBe('ratio');
    expect(taskValueKind('positions_closed')).toBe('count');
    expect(taskValueKind('leverage_max')).toBe('leverage');
    expect(taskValueKind('sl_and_tp')).toBeNull();
    expect(taskHasSteps('return_min')).toBe(true);
    expect(taskHasSteps('risk_max')).toBe(false);
  });

  it('sends each task to where it is done', () => {
    expect(taskPlace('pending_order')).toBe('/demo/trading');
    expect(taskPlace('demo_auto_on')).toBe('/demo/trades');
    expect(taskPlace('competition_joined')).toBe('/demo/competition');
  });

  it('gives plurals a number and shares their text', () => {
    expect(taskValueForText({ template: 'positions_closed', value: '3' })).toBe(3);
    expect(taskValueForText({ template: 'risk_max', value: '1.5' })).toBe('1.5');
    expect(taskValueForText({ template: 'sl_and_tp', value: null })).toBe('');
  });

  it('reads only a well-formed task', () => {
    const task = {
      template: 'positions_closed',
      value: '2',
      progress: '1',
      goal: '2',
      started_at: '2026-12-11T10:00:00Z',
      completed_at: null,
    };
    expect(readLessonTask(task)).toEqual(task);
    expect(readLessonTask({ ...task, template: 'win_big' })).toBeNull();
    expect(readLessonTask({ ...task, progress: 1 })).toBeNull();
    expect(readLessonTask(null)).toBeNull();
  });

  it('reads the admin view with safe counts', () => {
    expect(readAdminLessonTask({ template: null, value: null, started: 3, completed: -1 })).toEqual(
      {
        template: null,
        value: null,
        started: 3,
        completed: 0,
      },
    );
  });
});
