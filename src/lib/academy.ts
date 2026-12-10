import type { Locale } from '@/i18n/routing';

/** What the admin builds, from the top down. */
export const academyKinds = ['path', 'course', 'unit', 'lesson'] as const;
export type AcademyKind = (typeof academyKinds)[number];

/** The child kind of each kind, for "add a course to this path". */
export const childKind: Record<AcademyKind, AcademyKind | null> = {
  path: 'course',
  course: 'unit',
  unit: 'lesson',
  lesson: null,
};

/** The levels that can open a path (Bronze is everyone). */
export const unlockLevels = ['silver', 'gold', 'platinum', 'diamond'] as const;
export type UnlockLevel = (typeof unlockLevels)[number];

export function isAcademyKind(value: string): value is AcademyKind {
  return (academyKinds as readonly string[]).includes(value);
}

type Titled = { title_ar: string; title_en: string };

/** The text in the reader's language, or the other one when it is missing. */
export function titleOf(item: Titled, locale: Locale): string {
  return (locale === 'ar' ? item.title_ar : item.title_en) || item.title_ar || item.title_en;
}

export function textOf(item: Record<string, unknown>, field: string, locale: Locale): string {
  const own = item[`${field}_${locale}`];
  const other = item[`${field}_${locale === 'ar' ? 'en' : 'ar'}`];
  return (typeof own === 'string' && own) || (typeof other === 'string' ? other : '');
}

// What subscribers read (get_academy, get_academy_course, get_academy_lesson).

export type AcademyLink = { title_ar: string; title_en: string; url: string };
type PathRef = Titled & { id: number };

export type AcademyCourseCard = Titled & {
  id: number;
  description_ar: string;
  description_en: string;
  lessons: number;
  done: number;
  minutes: number;
};

export type AcademyPath = Titled & {
  id: number;
  description_ar: string;
  description_en: string;
  unlock_level: string | null;
  after: PathRef | null;
  open: boolean;
  courses: AcademyCourseCard[];
};

export type Academy = { level: string; paths: AcademyPath[] };

export type AcademyCourse = Titled & {
  id: number;
  description_ar: string;
  description_en: string;
  path: PathRef & { unlock_level: string | null; after: PathRef | null };
  open: boolean;
  lessons: number;
  done: number;
  minutes: number;
  units: (Titled & {
    id: number;
    lessons: (Titled & { id: number; minutes: number | null; done: boolean })[];
  })[];
};

export type AcademyLesson = Titled & {
  id: number;
  summary_ar: string;
  summary_en: string;
  video_url: string | null;
  minutes: number | null;
  links: AcademyLink[];
  course: PathRef;
  path: PathRef;
  number: number;
  count: number;
  previous: number | null;
  next: number | null;
  position_seconds: number;
  completed_at: string | null;
};

// What the admin edits (admin_academy_tree).

type AdminBase = Titled & {
  id: number;
  position: number;
  created_at: string;
  updated_at: string;
};
export type AdminLesson = AdminBase & {
  unit_id: number;
  summary_ar: string;
  summary_en: string;
  video_url: string | null;
  duration_minutes: number | null;
  links: AcademyLink[];
  published_at: string | null;
  finished: number;
};
export type AdminUnit = AdminBase & { course_id: number; lessons: AdminLesson[] };
export type AdminCourse = AdminBase & {
  path_id: number;
  description_ar: string;
  description_en: string;
  published_at: string | null;
  units: AdminUnit[];
};
export type AdminPath = AdminBase & {
  description_ar: string;
  description_en: string;
  unlock_level: string | null;
  unlock_after_path: number | null;
  published_at: string | null;
  courses: AdminCourse[];
};
export type AdminAcademyItem = AdminPath | AdminCourse | AdminUnit | AdminLesson;

/** Draft, scheduled or published, from published_at. */
export function publishState(publishedAt: string | null | undefined, now = Date.now()) {
  if (!publishedAt) return 'draft' as const;
  return new Date(publishedAt).getTime() > now ? ('scheduled' as const) : ('published' as const);
}

// The video ------------------------------------------------------------------------------

export type Video =
  { kind: 'embed'; src: string } | { kind: 'file'; src: string } | { kind: 'link'; href: string };

const VIDEO_FILE = /\.(mp4|webm|ogg|m4v)(\?.*)?$/i;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;

/**
 * How to show a lesson's video. The host is not chosen yet, so any https link works: the
 * known hosts play inside the page (YouTube without its tracking cookies, Vimeo, Bunny),
 * a file plays in the browser's own player (which also resumes where it stopped), and
 * anything else opens in a new tab.
 */
export function videoFor(url: string | null): Video | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.replace(/^www\.|^m\./, '');

  let youtube: string | null = null;
  if (host === 'youtu.be') youtube = parsed.pathname.slice(1);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    youtube =
      parsed.searchParams.get('v') ??
      parsed.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] ??
      null;
  }
  if (youtube && YOUTUBE_ID.test(youtube)) {
    return { kind: 'embed', src: `https://www.youtube-nocookie.com/embed/${youtube}?rel=0` };
  }

  const vimeo = host === 'vimeo.com' ? parsed.pathname.match(/^\/([0-9]{5,12})/)?.[1] : null;
  if (vimeo) return { kind: 'embed', src: `https://player.vimeo.com/video/${vimeo}?dnt=1` };
  if (host === 'player.vimeo.com') return { kind: 'embed', src: parsed.href };

  if (host === 'iframe.mediadelivery.net' || host === 'player.mediadelivery.net') {
    return { kind: 'embed', src: parsed.href };
  }

  if (VIDEO_FILE.test(parsed.pathname)) return { kind: 'file', src: parsed.href };
  return { kind: 'link', href: parsed.href };
}

/** The summary's paragraphs: blank lines separate them; nothing is read as markup. */
export function paragraphs(text: string): string[] {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}
