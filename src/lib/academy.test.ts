import { describe, expect, it } from 'vitest';

import { paragraphs, publishState, videoFor } from './academy';

describe('videoFor', () => {
  it('plays YouTube without its tracking cookies', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://m.youtube.com/shorts/dQw4w9WgXcQ',
    ]) {
      expect(videoFor(url)).toEqual({
        kind: 'embed',
        src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
      });
    }
  });

  it('plays Vimeo and Bunny inside the page', () => {
    expect(videoFor('https://vimeo.com/123456789')).toEqual({
      kind: 'embed',
      src: 'https://player.vimeo.com/video/123456789?dnt=1',
    });
    expect(videoFor('https://iframe.mediadelivery.net/embed/1/abc')?.kind).toBe('embed');
  });

  it('plays a video file in the browser, and opens anything else', () => {
    expect(videoFor('https://cdn.example.test/v/lesson.mp4')).toEqual({
      kind: 'file',
      src: 'https://cdn.example.test/v/lesson.mp4',
    });
    expect(videoFor('https://drive.example.test/watch/1')).toEqual({
      kind: 'link',
      href: 'https://drive.example.test/watch/1',
    });
  });

  it('refuses what is not https', () => {
    expect(videoFor('http://youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(videoFor('javascript:alert(1)')).toBeNull();
    expect(videoFor('not a link')).toBeNull();
    expect(videoFor(null)).toBeNull();
  });
});

describe('publishState', () => {
  it('reads draft, scheduled and published', () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    expect(publishState(null, now)).toBe('draft');
    expect(publishState('2026-12-11T00:00:00Z', now)).toBe('scheduled');
    expect(publishState('2026-12-09T00:00:00Z', now)).toBe('published');
  });
});

describe('paragraphs', () => {
  it('splits on blank lines and keeps markup as text', () => {
    expect(paragraphs('One\nline\n\n  <b>Two</b>  \n\n\n')).toEqual(['One\nline', '<b>Two</b>']);
  });
});
