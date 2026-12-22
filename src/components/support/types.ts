import type { Database } from '@/types/database';

type Functions = Database['public']['Functions'];

/** One line of the account's tickets (public.get_my_support_tickets). */
export type SupportTicketRow = Functions['get_my_support_tickets']['Returns'][number];

/** What the support screen needs (public.get_support_info); a limit is null while closed. */
export type SupportInfo = {
  [K in keyof Functions['get_support_info']['Returns'][number]]: K extends
    'accepting' | 'tickets_today' | 'messages_today' | 'open_now'
    ? Functions['get_support_info']['Returns'][number][K]
    : number | null;
};

export type SupportFile = { path: string; content_type: string; size: number };

export type SupportMessage = {
  id: number;
  from_staff: boolean;
  body: string;
  created_at: string;
  files: SupportFile[];
};

/** One ticket with its messages (public.get_my_support_ticket). */
export type SupportTicket = {
  id: number;
  category: string;
  subject: string;
  status: string;
  created_at: string;
  closed_at: string | null;
  trade: { id: number; instrument: string; code: string } | null;
  house_position: DisputePosition | null;
  messages: SupportMessage[];
};

/** A closed trade the account joined, for a dispute. */
export type DisputeTrade = { id: number; label: string };
export type DisputePosition = { id: number; symbol: string; opened_at: string };
