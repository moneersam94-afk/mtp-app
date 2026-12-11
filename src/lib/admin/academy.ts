import { notFound } from 'next/navigation';

import type { AcademyKind, AdminAcademyItem, AdminPath, AdminQuiz } from '@/lib/academy';
import { readAdminLessonTask, type AdminLessonTask } from '@/lib/lesson-tasks';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * The whole academy, drafts included. Anyone without academy.manage gets "not found", so
 * the admin area does not announce itself.
 */
export async function loadAcademyTree() {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_academy_tree');
  if (error?.code === '42501') notFound();
  return { paths: (data ?? []) as unknown as AdminPath[], failed: Boolean(error) };
}

/** Finds one item of a kind in the tree, with the titles of the items above it. */
export function findItem(paths: AdminPath[], kind: AcademyKind, id: number) {
  for (const path of paths) {
    if (kind === 'path' && path.id === id) return { item: path as AdminAcademyItem, trail: [] };
    for (const course of path.courses) {
      if (kind === 'course' && course.id === id) return { item: course, trail: [path] };
      for (const unit of course.units) {
        if (kind === 'unit' && unit.id === id) return { item: unit, trail: [path, course] };
        for (const lesson of unit.lessons) {
          if (kind === 'lesson' && lesson.id === id)
            return { item: lesson, trail: [path, course, unit] };
        }
      }
    }
  }
  return null;
}

/** One quiz with its bank and results, or "not found" for a missing quiz or a non-admin. */
export async function loadAdminQuiz(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_academy_quiz', { p_quiz_id: id });
  if (error?.code === '42501' || error?.code === 'P0002') notFound();
  return { quiz: data as unknown as AdminQuiz | null, failed: Boolean(error) };
}

/** A unit or a course in the tree, with the titles above it, for a new quiz. */
export function findQuizParent(paths: AdminPath[], unitId: number | null, courseId: number | null) {
  for (const path of paths) {
    for (const course of path.courses) {
      if (courseId !== null && course.id === courseId) {
        return { kind: 'course' as const, item: course, trail: [path], quiz: course.final };
      }
      for (const unit of course.units) {
        if (unitId !== null && unit.id === unitId) {
          return { kind: 'unit' as const, item: unit, trail: [path, course], quiz: unit.quiz };
        }
      }
    }
  }
  return null;
}

/** A lesson's practical task as the admin edits it; null when it cannot be read. */
export async function loadLessonTask(lessonId: number): Promise<AdminLessonTask | null> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_lesson_task', { p_lesson_id: lessonId });
  return error ? null : readAdminLessonTask(data);
}
