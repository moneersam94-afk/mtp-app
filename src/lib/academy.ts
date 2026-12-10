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
  /** Every lesson finished and every quiz passed. */
  finished: boolean;
};

/** A quiz as a course page shows it. */
export type AcademyQuizBrief = { id: number; passed: boolean };

export type AcademyPath = Titled & {
  id: number;
  description_ar: string;
  description_en: string;
  unlock_level: string | null;
  after: PathRef | null;
  open: boolean;
  finished: boolean;
  courses: AcademyCourseCard[];
};

export type Academy = { level: string; paths: AcademyPath[] };

export type AcademyCourse = Titled & {
  id: number;
  description_ar: string;
  description_en: string;
  path: PathRef & { unlock_level: string | null; after: PathRef | null };
  open: boolean;
  finished: boolean;
  final: AcademyQuizBrief | null;
  lessons: number;
  done: number;
  minutes: number;
  units: (Titled & {
    id: number;
    quiz: AcademyQuizBrief | null;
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
  /** The unit's quiz, on the unit's last lesson. */
  unit_quiz: AcademyQuizBrief | null;
  /** The course's final, on the course's last lesson. */
  final: AcademyQuizBrief | null;
  position_seconds: number;
  completed_at: string | null;
};

// Quizzes (get_academy_quiz, start_academy_quiz, submit_academy_quiz).

export const questionKinds = ['single', 'true_false'] as const;
export type QuestionKind = (typeof questionKinds)[number];

/** The answers of a single-choice question; a true-or-false one has none stored. */
export type QuestionOption = { text_ar: string; text_en: string };

export type QuizQuestion = {
  id: number;
  kind: QuestionKind;
  text_ar: string;
  text_en: string;
  options: QuestionOption[];
};

/** A submitted attempt. The right answers come only with a pass. */
export type QuizResult = {
  id: number;
  submitted_at: string;
  correct_count: number;
  total: number;
  passed: boolean;
  pass_percent: number;
  questions: (QuizQuestion & {
    chosen: number;
    right: boolean;
    correct?: number;
    explanation_ar?: string;
    explanation_en?: string;
  })[];
};

export type QuizState = 'passed' | 'open' | 'waiting' | 'ready' | 'unavailable';

export type AcademyQuiz = Titled & {
  id: number;
  kind: 'unit' | 'course';
  course: PathRef;
  question_count: number;
  pass_percent: number;
  state: QuizState;
  retry_at: string | null;
  attempt?: { id: number; started_at: string; pass_percent: number; questions: QuizQuestion[] };
  result?: QuizResult;
};

/** The answers a question offers, in order: its own, or true and false. */
export function answersOf(
  question: Pick<QuizQuestion, 'kind' | 'options'>,
  labels: { true: string; false: string },
  locale: Locale,
): string[] {
  if (question.kind === 'true_false') return [labels.true, labels.false];
  return question.options.map((option) => textOf(option, 'text', locale));
}

// Certificates (get_my_academy_certificates, claim_academy_certificate, get_academy_certificate).

export const certificateNameKinds = ['username', 'verified'] as const;
export type CertificateNameKind = (typeof certificateNameKinds)[number];

/** A certificate as issued: the path's title as it was then, and the name chosen. */
export type AcademyCertificate = {
  code: string;
  name: string;
  name_kind: CertificateNameKind;
  path_title_ar: string;
  path_title_en: string;
  issued_at: string;
};

export type MyCertificates = {
  username: string | null;
  verified_name: string | null;
  referral_code: string;
  /** Finished paths, each with its certificate once claimed. */
  paths: (Titled & { id: number; certificate: AcademyCertificate | null })[];
};

/** A certificate's code in two groups of five, easier to read out: ABCDE-FGHJK. */
export function formatCertificateCode(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

/**
 * The public page of a certificate. A shared link carries the subscriber's invitation code,
 * so someone who signs up from it joins their team.
 */
export function certificatePath(locale: Locale, code: string, referralCode?: string): string {
  const ref = referralCode ? `?ref=${encodeURIComponent(referralCode)}` : '';
  return `${locale === 'en' ? '/en' : ''}/certificate/${formatCertificateCode(code)}${ref}`;
}

/** Latin letters only: the preview image has no Arabic shaping, so other names stay off it. */
export function isLatinName(name: string): boolean {
  return /^[A-Za-z][A-Za-z .'-]*$/.test(name);
}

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
/** A quiz in the admin's tree: how many questions an attempt draws and the bank's size. */
export type AdminQuizBrief = {
  id: number;
  question_count: number;
  published_at: string | null;
  bank: number;
};
export type AdminUnit = AdminBase & {
  course_id: number;
  quiz: AdminQuizBrief | null;
  lessons: AdminLesson[];
};
export type AdminCourse = AdminBase & {
  path_id: number;
  description_ar: string;
  description_en: string;
  published_at: string | null;
  final: AdminQuizBrief | null;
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

export type AdminQuestion = QuizQuestion & {
  quiz_id: number;
  correct: number;
  explanation_ar: string;
  explanation_en: string;
  retired_at: string | null;
  /** How many submitted attempts drew it, and how many of those answered it wrong. */
  drawn: number;
  wrong: number;
};

/** One quiz as the admin edits it (admin_academy_quiz). */
export type AdminQuiz = {
  id: number;
  unit_id: number | null;
  course_id: number | null;
  question_count: number;
  published_at: string | null;
  unit: (Titled & { id: number; course_id: number }) | null;
  course: (Titled & { id: number }) | null;
  bank: number;
  attempts: number;
  passes: number;
  questions: AdminQuestion[];
};

/** The questions per attempt the editor suggests, as approved with step 8b. */
export const defaultQuestionCount = { unit: 5, course: 10 } as const;

/** A quiz is published only while its bank holds twice the questions an attempt draws. */
export function bankIsEnough(bank: number, questionCount: number): boolean {
  return bank >= 2 * questionCount;
}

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
