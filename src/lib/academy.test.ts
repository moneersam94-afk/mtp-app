import { describe, expect, it } from 'vitest';

import {
  answersOf,
  bankIsEnough,
  certificatePath,
  formatCertificateCode,
  isLatinName,
  paragraphs,
  publishState,
  videoFor,
} from './academy';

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

describe('answersOf', () => {
  const labels = { true: 'True', false: 'False' };
  it('offers true then false, matching the database (0 is true)', () => {
    expect(answersOf({ kind: 'true_false', options: [] }, labels, 'en')).toEqual(['True', 'False']);
  });
  it("offers a question's own answers in the reader's language, or the other one", () => {
    const options = [
      { text_ar: 'أ', text_en: 'A' },
      { text_ar: 'ب', text_en: '' },
    ];
    expect(answersOf({ kind: 'single', options }, labels, 'ar')).toEqual(['أ', 'ب']);
    expect(answersOf({ kind: 'single', options }, labels, 'en')).toEqual(['A', 'ب']);
  });
});

describe('bankIsEnough', () => {
  it('needs twice the questions an attempt draws', () => {
    expect(bankIsEnough(9, 5)).toBe(false);
    expect(bankIsEnough(10, 5)).toBe(true);
  });
});

describe('certificates', () => {
  it('groups the code in fives', () => {
    expect(formatCertificateCode('ABCDE23456')).toBe('ABCDE-23456');
  });
  it("links the public page in the reader's language, with the invitation code", () => {
    expect(certificatePath('ar', 'ABCDE23456', 'K4T2345A')).toBe(
      '/certificate/ABCDE-23456?ref=K4T2345A',
    );
    expect(certificatePath('en', 'ABCDE23456')).toBe('/en/certificate/ABCDE-23456');
  });
  it('puts only Latin names on the preview image', () => {
    expect(isLatinName("Layla O'Neil-Haddad")).toBe(true);
    expect(isLatinName('ليلى حداد')).toBe(false);
    expect(isLatinName('layla.h')).toBe(true);
  });
});
