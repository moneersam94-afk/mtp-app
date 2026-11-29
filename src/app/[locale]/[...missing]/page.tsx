import { notFound } from 'next/navigation';

// Catches unknown paths so that they get the translated "not found" page.
export default function MissingPage() {
  notFound();
}
