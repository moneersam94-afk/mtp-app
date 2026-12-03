'use client';

import { Printer } from 'lucide-react';

import { Button } from '@/components/ui/button';

/** The browser's own print dialog, which also saves as PDF, with Arabic shaped correctly. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button onClick={() => window.print()} className="print:hidden">
      <Printer aria-hidden="true" className="size-5" />
      {label}
    </Button>
  );
}
