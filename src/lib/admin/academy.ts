import { notFound } from 'next/navigation';

import type { AcademyKind, AdminAcademyItem, AdminPath } from '@/lib/academy';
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
