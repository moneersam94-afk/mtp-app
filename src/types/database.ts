export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      academy_actions: {
        Row: {
          action: string;
          created_at: string;
          created_by: string;
          item_id: number;
          kind: string;
          request_id: string;
        };
        Insert: {
          action: string;
          created_at?: string;
          created_by: string;
          item_id: number;
          kind: string;
          request_id: string;
        };
        Update: {
          action?: string;
          created_at?: string;
          created_by?: string;
          item_id?: number;
          kind?: string;
          request_id?: string;
        };
        Relationships: [];
      };
      academy_certificates: {
        Row: {
          code: string;
          id: number;
          issued_at: string;
          name: string;
          name_kind: string;
          path_id: number;
          path_title_ar: string;
          path_title_en: string;
          user_id: string;
        };
        Insert: {
          code: string;
          id?: never;
          issued_at?: string;
          name: string;
          name_kind: string;
          path_id: number;
          path_title_ar: string;
          path_title_en: string;
          user_id: string;
        };
        Update: {
          code?: string;
          id?: never;
          issued_at?: string;
          name?: string;
          name_kind?: string;
          path_id?: number;
          path_title_ar?: string;
          path_title_en?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_certificates_path_id_fkey';
            columns: ['path_id'];
            isOneToOne: false;
            referencedRelation: 'academy_paths';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'academy_certificates_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_courses: {
        Row: {
          created_at: string;
          description_ar: string;
          description_en: string;
          id: number;
          path_id: number;
          position: number;
          published_at: string | null;
          title_ar: string;
          title_en: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          description_ar?: string;
          description_en?: string;
          id?: never;
          path_id: number;
          position: number;
          published_at?: string | null;
          title_ar: string;
          title_en: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description_ar?: string;
          description_en?: string;
          id?: never;
          path_id?: number;
          position?: number;
          published_at?: string | null;
          title_ar?: string;
          title_en?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_courses_path_id_fkey';
            columns: ['path_id'];
            isOneToOne: false;
            referencedRelation: 'academy_paths';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_lesson_tasks: {
        Row: {
          lesson_id: number;
          template: string;
          updated_at: string;
          updated_by: string;
          value: number | null;
        };
        Insert: {
          lesson_id: number;
          template: string;
          updated_at?: string;
          updated_by: string;
          value?: number | null;
        };
        Update: {
          lesson_id?: number;
          template?: string;
          updated_at?: string;
          updated_by?: string;
          value?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_lesson_tasks_lesson_id_fkey';
            columns: ['lesson_id'];
            isOneToOne: true;
            referencedRelation: 'academy_lessons';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_lessons: {
        Row: {
          created_at: string;
          duration_minutes: number | null;
          id: number;
          links: Json;
          position: number;
          published_at: string | null;
          summary_ar: string;
          summary_en: string;
          title_ar: string;
          title_en: string;
          unit_id: number;
          updated_at: string;
          video_url: string | null;
        };
        Insert: {
          created_at?: string;
          duration_minutes?: number | null;
          id?: never;
          links?: Json;
          position: number;
          published_at?: string | null;
          summary_ar?: string;
          summary_en?: string;
          title_ar: string;
          title_en: string;
          unit_id: number;
          updated_at?: string;
          video_url?: string | null;
        };
        Update: {
          created_at?: string;
          duration_minutes?: number | null;
          id?: never;
          links?: Json;
          position?: number;
          published_at?: string | null;
          summary_ar?: string;
          summary_en?: string;
          title_ar?: string;
          title_en?: string;
          unit_id?: number;
          updated_at?: string;
          video_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_lessons_unit_id_fkey';
            columns: ['unit_id'];
            isOneToOne: false;
            referencedRelation: 'academy_units';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_path_completions: {
        Row: {
          completed_at: string;
          path_id: number;
          user_id: string;
        };
        Insert: {
          completed_at?: string;
          path_id: number;
          user_id: string;
        };
        Update: {
          completed_at?: string;
          path_id?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_path_completions_path_id_fkey';
            columns: ['path_id'];
            isOneToOne: false;
            referencedRelation: 'academy_paths';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'academy_path_completions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_paths: {
        Row: {
          created_at: string;
          description_ar: string;
          description_en: string;
          id: number;
          position: number;
          published_at: string | null;
          title_ar: string;
          title_en: string;
          unlock_after_path: number | null;
          unlock_level: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          description_ar?: string;
          description_en?: string;
          id?: never;
          position: number;
          published_at?: string | null;
          title_ar: string;
          title_en: string;
          unlock_after_path?: number | null;
          unlock_level?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description_ar?: string;
          description_en?: string;
          id?: never;
          position?: number;
          published_at?: string | null;
          title_ar?: string;
          title_en?: string;
          unlock_after_path?: number | null;
          unlock_level?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_paths_unlock_after_path_fkey';
            columns: ['unlock_after_path'];
            isOneToOne: false;
            referencedRelation: 'academy_paths';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_progress: {
        Row: {
          completed_at: string | null;
          lesson_id: number;
          position_seconds: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          completed_at?: string | null;
          lesson_id: number;
          position_seconds?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          completed_at?: string | null;
          lesson_id?: number;
          position_seconds?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_progress_lesson_id_fkey';
            columns: ['lesson_id'];
            isOneToOne: false;
            referencedRelation: 'academy_lessons';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_questions: {
        Row: {
          correct: number;
          created_at: string;
          explanation_ar: string;
          explanation_en: string;
          id: number;
          kind: string;
          options: Json;
          quiz_id: number;
          retired_at: string | null;
          text_ar: string;
          text_en: string;
          updated_at: string;
        };
        Insert: {
          correct: number;
          created_at?: string;
          explanation_ar?: string;
          explanation_en?: string;
          id?: never;
          kind: string;
          options?: Json;
          quiz_id: number;
          retired_at?: string | null;
          text_ar: string;
          text_en: string;
          updated_at?: string;
        };
        Update: {
          correct?: number;
          created_at?: string;
          explanation_ar?: string;
          explanation_en?: string;
          id?: never;
          kind?: string;
          options?: Json;
          quiz_id?: number;
          retired_at?: string | null;
          text_ar?: string;
          text_en?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_questions_quiz_id_fkey';
            columns: ['quiz_id'];
            isOneToOne: false;
            referencedRelation: 'academy_quizzes';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_quiz_attempts: {
        Row: {
          answers: Json | null;
          correct_count: number | null;
          id: number;
          pass_percent: number;
          passed: boolean | null;
          question_ids: number[];
          questions: Json;
          quiz_id: number;
          started_at: string;
          submitted_at: string | null;
          user_id: string;
        };
        Insert: {
          answers?: Json | null;
          correct_count?: number | null;
          id?: never;
          pass_percent: number;
          passed?: boolean | null;
          question_ids: number[];
          questions: Json;
          quiz_id: number;
          started_at?: string;
          submitted_at?: string | null;
          user_id: string;
        };
        Update: {
          answers?: Json | null;
          correct_count?: number | null;
          id?: never;
          pass_percent?: number;
          passed?: boolean | null;
          question_ids?: number[];
          questions?: Json;
          quiz_id?: number;
          started_at?: string;
          submitted_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_quiz_attempts_quiz_id_fkey';
            columns: ['quiz_id'];
            isOneToOne: false;
            referencedRelation: 'academy_quizzes';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_quizzes: {
        Row: {
          course_id: number | null;
          created_at: string;
          id: number;
          published_at: string | null;
          question_count: number;
          unit_id: number | null;
          updated_at: string;
        };
        Insert: {
          course_id?: number | null;
          created_at?: string;
          id?: never;
          published_at?: string | null;
          question_count: number;
          unit_id?: number | null;
          updated_at?: string;
        };
        Update: {
          course_id?: number | null;
          created_at?: string;
          id?: never;
          published_at?: string | null;
          question_count?: number;
          unit_id?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_quizzes_course_id_fkey';
            columns: ['course_id'];
            isOneToOne: true;
            referencedRelation: 'academy_courses';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'academy_quizzes_unit_id_fkey';
            columns: ['unit_id'];
            isOneToOne: true;
            referencedRelation: 'academy_units';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_task_progress: {
        Row: {
          checked_at: string;
          completed_at: string | null;
          lesson_id: number;
          started_at: string;
          template: string | null;
          user_id: string;
          value: number | null;
        };
        Insert: {
          checked_at?: string;
          completed_at?: string | null;
          lesson_id: number;
          started_at?: string;
          template?: string | null;
          user_id: string;
          value?: number | null;
        };
        Update: {
          checked_at?: string;
          completed_at?: string | null;
          lesson_id?: number;
          started_at?: string;
          template?: string | null;
          user_id?: string;
          value?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_task_progress_lesson_id_fkey';
            columns: ['lesson_id'];
            isOneToOne: false;
            referencedRelation: 'academy_lessons';
            referencedColumns: ['id'];
          },
        ];
      };
      academy_units: {
        Row: {
          course_id: number;
          created_at: string;
          id: number;
          position: number;
          title_ar: string;
          title_en: string;
          updated_at: string;
        };
        Insert: {
          course_id: number;
          created_at?: string;
          id?: never;
          position: number;
          title_ar: string;
          title_en: string;
          updated_at?: string;
        };
        Update: {
          course_id?: number;
          created_at?: string;
          id?: never;
          position?: number;
          title_ar?: string;
          title_en?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'academy_units_course_id_fkey';
            columns: ['course_id'];
            isOneToOne: false;
            referencedRelation: 'academy_courses';
            referencedColumns: ['id'];
          },
        ];
      };
      account_closures: {
        Row: {
          avatar_path: string | null;
          closed_at: string;
          closed_by: string;
          id: number;
          reason: string;
          request_id: string;
          ticket_id: number;
          user_id: string;
        };
        Insert: {
          avatar_path?: string | null;
          closed_at?: string;
          closed_by: string;
          id?: never;
          reason: string;
          request_id: string;
          ticket_id: number;
          user_id: string;
        };
        Update: {
          avatar_path?: string | null;
          closed_at?: string;
          closed_by?: string;
          id?: never;
          reason?: string;
          request_id?: string;
          ticket_id?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'account_closures_ticket_id_fkey';
            columns: ['ticket_id'];
            isOneToOne: false;
            referencedRelation: 'support_tickets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'account_closures_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      account_reopenings: {
        Row: {
          action_id: number;
          closure_id: number;
          reopened_at: string;
        };
        Insert: {
          action_id: number;
          closure_id: number;
          reopened_at?: string;
        };
        Update: {
          action_id?: number;
          closure_id?: number;
          reopened_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'account_reopenings_action_id_fkey';
            columns: ['action_id'];
            isOneToOne: true;
            referencedRelation: 'admin_account_actions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'account_reopenings_closure_id_fkey';
            columns: ['closure_id'];
            isOneToOne: true;
            referencedRelation: 'account_closures';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_account_actions: {
        Row: {
          action: string;
          created_at: string;
          created_by: string;
          id: number;
          reason: string;
          request_id: string;
          user_id: string;
        };
        Insert: {
          action: string;
          created_at?: string;
          created_by: string;
          id?: never;
          reason: string;
          request_id: string;
          user_id: string;
        };
        Update: {
          action?: string;
          created_at?: string;
          created_by?: string;
          id?: never;
          reason?: string;
          request_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'admin_account_actions_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'admin_account_actions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_messages: {
        Row: {
          body: Json;
          created_at: string;
          created_by: string;
          id: number;
          recipients: number;
          request_id: string;
          title: Json;
          user_id: string | null;
        };
        Insert: {
          body: Json;
          created_at?: string;
          created_by: string;
          id?: never;
          recipients: number;
          request_id: string;
          title: Json;
          user_id?: string | null;
        };
        Update: {
          body?: Json;
          created_at?: string;
          created_by?: string;
          id?: never;
          recipients?: number;
          request_id?: string;
          title?: Json;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'admin_messages_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          after: Json | null;
          before: Json | null;
          db_user: string;
          hash: string;
          id: number;
          occurred_at: string;
          prev_hash: string;
          reason: string | null;
          target_id: string | null;
          target_type: string;
        };
        Insert: {
          action: string;
          actor_id?: string | null;
          after?: Json | null;
          before?: Json | null;
          db_user: string;
          hash: string;
          id: number;
          occurred_at: string;
          prev_hash: string;
          reason?: string | null;
          target_id?: string | null;
          target_type: string;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          after?: Json | null;
          before?: Json | null;
          db_user?: string;
          hash?: string;
          id?: number;
          occurred_at?: string;
          prev_hash?: string;
          reason?: string | null;
          target_id?: string | null;
          target_type?: string;
        };
        Relationships: [];
      };
      auto_participation: {
        Row: {
          enabled: boolean;
          enabled_at: string | null;
          instruments: string[] | null;
          percent: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          enabled: boolean;
          enabled_at?: string | null;
          instruments?: string[] | null;
          percent: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          enabled?: boolean;
          enabled_at?: string | null;
          instruments?: string[] | null;
          percent?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      avatar_removals: {
        Row: {
          avatar_path: string;
          id: number;
          reason: string;
          removed_at: string;
          removed_by: string;
          request_id: string;
          user_id: string;
        };
        Insert: {
          avatar_path: string;
          id?: never;
          reason: string;
          removed_at?: string;
          removed_by: string;
          request_id: string;
          user_id: string;
        };
        Update: {
          avatar_path?: string;
          id?: never;
          reason?: string;
          removed_at?: string;
          removed_by?: string;
          request_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'avatar_removals_removed_by_fkey';
            columns: ['removed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'avatar_removals_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      blocked_withdrawal_addresses: {
        Row: {
          address: string;
          created_at: string;
          created_by: string | null;
          reason: string;
        };
        Insert: {
          address: string;
          created_at?: string;
          created_by?: string | null;
          reason: string;
        };
        Update: {
          address?: string;
          created_at?: string;
          created_by?: string | null;
          reason?: string;
        };
        Relationships: [];
      };
      casino_acknowledgements: {
        Row: {
          accepted_at: string;
          user_id: string;
          version: number;
        };
        Insert: {
          accepted_at?: string;
          user_id: string;
          version: number;
        };
        Update: {
          accepted_at?: string;
          user_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_acknowledgements_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'casino_acknowledgements_version_fkey';
            columns: ['version'];
            isOneToOne: false;
            referencedRelation: 'casino_disclosures';
            referencedColumns: ['version'];
          },
        ];
      };
      casino_actions: {
        Row: {
          action: string;
          actor: string | null;
          created_at: string;
          detail: Json;
          game: string | null;
          id: number;
          reason: string;
          request_id: string | null;
        };
        Insert: {
          action: string;
          actor?: string | null;
          created_at?: string;
          detail?: Json;
          game?: string | null;
          id?: never;
          reason: string;
          request_id?: string | null;
        };
        Update: {
          action?: string;
          actor?: string | null;
          created_at?: string;
          detail?: Json;
          game?: string | null;
          id?: never;
          reason?: string;
          request_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_actions_game_fkey';
            columns: ['game'];
            isOneToOne: false;
            referencedRelation: 'casino_games';
            referencedColumns: ['key'];
          },
        ];
      };
      casino_age_confirmations: {
        Row: {
          confirmed_at: string;
          min_age: number;
          user_id: string;
        };
        Insert: {
          confirmed_at?: string;
          min_age: number;
          user_id: string;
        };
        Update: {
          confirmed_at?: string;
          min_age?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_age_confirmations_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_blocks: {
        Row: {
          ends_at: string | null;
          id: number;
          kind: string;
          period: string;
          request_id: string;
          starts_at: string;
          user_id: string;
        };
        Insert: {
          ends_at?: string | null;
          id?: never;
          kind: string;
          period: string;
          request_id: string;
          starts_at?: string;
          user_id: string;
        };
        Update: {
          ends_at?: string | null;
          id?: never;
          kind?: string;
          period?: string;
          request_id?: string;
          starts_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_blocks_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_corrections: {
        Row: {
          actor: string;
          created_at: string;
          difference: number;
          evidence: string;
          id: number;
          ledger_transaction_id: number | null;
          moved: number;
          old_payout: number;
          reason: string;
          request_id: string;
          round_id: number;
          shortfall: number;
          true_payout: number;
          user_id: string;
        };
        Insert: {
          actor: string;
          created_at?: string;
          difference: number;
          evidence: string;
          id?: never;
          ledger_transaction_id?: number | null;
          moved: number;
          old_payout: number;
          reason: string;
          request_id: string;
          round_id: number;
          shortfall: number;
          true_payout: number;
          user_id: string;
        };
        Update: {
          actor?: string;
          created_at?: string;
          difference?: number;
          evidence?: string;
          id?: never;
          ledger_transaction_id?: number | null;
          moved?: number;
          old_payout?: number;
          reason?: string;
          request_id?: string;
          round_id?: number;
          shortfall?: number;
          true_payout?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_corrections_ledger_transaction_id_fkey';
            columns: ['ledger_transaction_id'];
            isOneToOne: true;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'casino_corrections_round_id_fkey';
            columns: ['round_id'];
            isOneToOne: true;
            referencedRelation: 'casino_rounds';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'casino_corrections_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_daily_checks: {
        Row: {
          created_at: string;
          day: string;
          expected_rtp: number;
          games: Json;
          problems: string[];
          reserve_end: number;
          reserve_start: number;
        };
        Insert: {
          created_at?: string;
          day: string;
          expected_rtp: number;
          games: Json;
          problems?: string[];
          reserve_end: number;
          reserve_start: number;
        };
        Update: {
          created_at?: string;
          day?: string;
          expected_rtp?: number;
          games?: Json;
          problems?: string[];
          reserve_end?: number;
          reserve_start?: number;
        };
        Relationships: [];
      };
      casino_demo_accounts: {
        Row: {
          chips: number;
          created_at: string;
          last_reset_at: string | null;
          period_started_at: string;
          user_id: string;
        };
        Insert: {
          chips: number;
          created_at?: string;
          last_reset_at?: string | null;
          period_started_at: string;
          user_id: string;
        };
        Update: {
          chips?: number;
          created_at?: string;
          last_reset_at?: string | null;
          period_started_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_demo_accounts_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_demo_rounds: {
        Row: {
          bet: number;
          created_at: string;
          game: string;
          id: number;
          multiplier: number;
          nonce: number;
          payout: number;
          request_id: string;
          result: number | null;
          rise_edge: number | null;
          rise_stop: number | null;
          rise_target: number | null;
          roll_over: boolean | null;
          seed_id: number;
          threshold: number | null;
          user_id: string;
          wheel_segment: number | null;
          wheel_table_id: number | null;
          win_chance: number;
          won: boolean;
        };
        Insert: {
          bet: number;
          created_at?: string;
          game: string;
          id?: never;
          multiplier: number;
          nonce: number;
          payout: number;
          request_id: string;
          result?: number | null;
          rise_edge?: number | null;
          rise_stop?: number | null;
          rise_target?: number | null;
          roll_over?: boolean | null;
          seed_id: number;
          threshold?: number | null;
          user_id: string;
          wheel_segment?: number | null;
          wheel_table_id?: number | null;
          win_chance: number;
          won: boolean;
        };
        Update: {
          bet?: number;
          created_at?: string;
          game?: string;
          id?: never;
          multiplier?: number;
          nonce?: number;
          payout?: number;
          request_id?: string;
          result?: number | null;
          rise_edge?: number | null;
          rise_stop?: number | null;
          rise_target?: number | null;
          roll_over?: boolean | null;
          seed_id?: number;
          threshold?: number | null;
          user_id?: string;
          wheel_segment?: number | null;
          wheel_table_id?: number | null;
          win_chance?: number;
          won?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_demo_rounds_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'casino_demo_accounts';
            referencedColumns: ['user_id'];
          },
          {
            foreignKeyName: 'casino_demo_rounds_wheel_table_id_fkey';
            columns: ['wheel_table_id'];
            isOneToOne: false;
            referencedRelation: 'casino_wheel_tables';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_demo_transactions: {
        Row: {
          chips_change: number;
          created_at: string;
          dedupe_key: string;
          house_change: number;
          id: number;
          kind: string;
          round_id: number | null;
          user_id: string;
        };
        Insert: {
          chips_change: number;
          created_at?: string;
          dedupe_key: string;
          house_change: number;
          id?: never;
          kind: string;
          round_id?: number | null;
          user_id: string;
        };
        Update: {
          chips_change?: number;
          created_at?: string;
          dedupe_key?: string;
          house_change?: number;
          id?: never;
          kind?: string;
          round_id?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_demo_transactions_round_id_fkey';
            columns: ['round_id'];
            isOneToOne: true;
            referencedRelation: 'casino_demo_rounds';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'casino_demo_transactions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'casino_demo_accounts';
            referencedColumns: ['user_id'];
          },
        ];
      };
      casino_disclosures: {
        Row: {
          body_ar: string;
          body_en: string;
          published_at: string;
          published_by: string;
          request_id: string;
          version: number;
        };
        Insert: {
          body_ar: string;
          body_en: string;
          published_at?: string;
          published_by: string;
          request_id: string;
          version: number;
        };
        Update: {
          body_ar?: string;
          body_en?: string;
          published_at?: string;
          published_by?: string;
          request_id?: string;
          version?: number;
        };
        Relationships: [];
      };
      casino_flag_reviews: {
        Row: {
          actor: string;
          created_at: string;
          decision: string;
          flag_id: number;
          id: number;
          reason: string;
          request_id: string;
        };
        Insert: {
          actor: string;
          created_at?: string;
          decision: string;
          flag_id: number;
          id?: never;
          reason: string;
          request_id: string;
        };
        Update: {
          actor?: string;
          created_at?: string;
          decision?: string;
          flag_id?: number;
          id?: never;
          reason?: string;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_flag_reviews_actor_fkey';
            columns: ['actor'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'casino_flag_reviews_flag_id_fkey';
            columns: ['flag_id'];
            isOneToOne: true;
            referencedRelation: 'casino_flags';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_flags: {
        Row: {
          created_at: string;
          detail: Json;
          id: number;
          kind: string;
          subject: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          detail: Json;
          id?: never;
          kind: string;
          subject?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          detail?: Json;
          id?: never;
          kind?: string;
          subject?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_flags_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_games: {
        Row: {
          enabled: boolean;
          key: string;
          updated_at: string;
        };
        Insert: {
          enabled?: boolean;
          key: string;
          updated_at?: string;
        };
        Update: {
          enabled?: boolean;
          key?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      casino_limit_changes: {
        Row: {
          amount: number | null;
          created_at: string;
          effective_at: string;
          id: number;
          kind: string;
          minutes: number | null;
          request_id: string;
          user_id: string;
        };
        Insert: {
          amount?: number | null;
          created_at?: string;
          effective_at: string;
          id?: never;
          kind: string;
          minutes?: number | null;
          request_id: string;
          user_id: string;
        };
        Update: {
          amount?: number | null;
          created_at?: string;
          effective_at?: string;
          id?: never;
          kind?: string;
          minutes?: number | null;
          request_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_limit_changes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_reopen_requests: {
        Row: {
          block_id: number;
          effective_at: string;
          request_id: string;
          requested_at: string;
        };
        Insert: {
          block_id: number;
          effective_at: string;
          request_id: string;
          requested_at?: string;
        };
        Update: {
          block_id?: number;
          effective_at?: string;
          request_id?: string;
          requested_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_reopen_requests_block_id_fkey';
            columns: ['block_id'];
            isOneToOne: true;
            referencedRelation: 'casino_blocks';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_rounds: {
        Row: {
          bet: number;
          created_at: string;
          game: string;
          id: number;
          ledger_transaction_id: number | null;
          multiplier: number;
          nonce: number;
          payout: number;
          request_id: string;
          result: number | null;
          rise_edge: number | null;
          rise_stop: number | null;
          rise_target: number | null;
          roll_over: boolean | null;
          seed_id: number;
          threshold: number | null;
          user_id: string;
          wheel_segment: number | null;
          wheel_table_id: number | null;
          win_chance: number;
          won: boolean;
        };
        Insert: {
          bet: number;
          created_at?: string;
          game: string;
          id?: never;
          ledger_transaction_id?: number | null;
          multiplier: number;
          nonce: number;
          payout: number;
          request_id: string;
          result?: number | null;
          rise_edge?: number | null;
          rise_stop?: number | null;
          rise_target?: number | null;
          roll_over?: boolean | null;
          seed_id: number;
          threshold?: number | null;
          user_id: string;
          wheel_segment?: number | null;
          wheel_table_id?: number | null;
          win_chance: number;
          won: boolean;
        };
        Update: {
          bet?: number;
          created_at?: string;
          game?: string;
          id?: never;
          ledger_transaction_id?: number | null;
          multiplier?: number;
          nonce?: number;
          payout?: number;
          request_id?: string;
          result?: number | null;
          rise_edge?: number | null;
          rise_stop?: number | null;
          rise_target?: number | null;
          roll_over?: boolean | null;
          seed_id?: number;
          threshold?: number | null;
          user_id?: string;
          wheel_segment?: number | null;
          wheel_table_id?: number | null;
          win_chance?: number;
          won?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_rounds_ledger_transaction_id_fkey';
            columns: ['ledger_transaction_id'];
            isOneToOne: true;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'casino_rounds_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'casino_rounds_wheel_table_id_fkey';
            columns: ['wheel_table_id'];
            isOneToOne: false;
            referencedRelation: 'casino_wheel_tables';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_sessions: {
        Row: {
          checked_at: string;
          id: number;
          last_bet_at: string;
          started_at: string;
          user_id: string;
        };
        Insert: {
          checked_at?: string;
          id?: never;
          last_bet_at?: string;
          started_at?: string;
          user_id: string;
        };
        Update: {
          checked_at?: string;
          id?: never;
          last_bet_at?: string;
          started_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'casino_sessions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      casino_state: {
        Row: {
          id: boolean;
          kill_on: boolean;
          real_on: boolean;
          real_paused_at: string | null;
          real_resumed_at: string | null;
          updated_at: string;
        };
        Insert: {
          id?: boolean;
          kill_on?: boolean;
          real_on?: boolean;
          real_paused_at?: string | null;
          real_resumed_at?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: boolean;
          kill_on?: boolean;
          real_on?: boolean;
          real_paused_at?: string | null;
          real_resumed_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      casino_wheel_tables: {
        Row: {
          active: boolean;
          created_at: string;
          id: number;
          segments: number[];
        };
        Insert: {
          active?: boolean;
          created_at?: string;
          id?: never;
          segments: number[];
        };
        Update: {
          active?: boolean;
          created_at?: string;
          id?: never;
          segments?: number[];
        };
        Relationships: [];
      };
      chain_scan_state: {
        Row: {
          chain: string;
          last_block: number | null;
          start_block: number | null;
          updated_at: string;
        };
        Insert: {
          chain: string;
          last_block?: number | null;
          start_block?: number | null;
          updated_at?: string;
        };
        Update: {
          chain?: string;
          last_block?: number | null;
          start_block?: number | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      challenge_actions: {
        Row: {
          action: string;
          challenge_id: number;
          created_at: string;
          created_by: string;
          request_id: string;
        };
        Insert: {
          action: string;
          challenge_id: number;
          created_at?: string;
          created_by: string;
          request_id: string;
        };
        Update: {
          action?: string;
          challenge_id?: number;
          created_at?: string;
          created_by?: string;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'challenge_actions_challenge_id_fkey';
            columns: ['challenge_id'];
            isOneToOne: false;
            referencedRelation: 'challenges';
            referencedColumns: ['id'];
          },
        ];
      };
      challenge_prizes: {
        Row: {
          amount: number;
          awarded_at: string;
          cancel_reason: string | null;
          cancel_request_id: string | null;
          challenge_id: number;
          expires_at: string | null;
          id: number;
          settle_transaction_id: number | null;
          settled_at: string | null;
          status: string;
          transaction_id: number;
          user_id: string;
        };
        Insert: {
          amount: number;
          awarded_at?: string;
          cancel_reason?: string | null;
          cancel_request_id?: string | null;
          challenge_id: number;
          expires_at?: string | null;
          id?: never;
          settle_transaction_id?: number | null;
          settled_at?: string | null;
          status: string;
          transaction_id: number;
          user_id: string;
        };
        Update: {
          amount?: number;
          awarded_at?: string;
          cancel_reason?: string | null;
          cancel_request_id?: string | null;
          challenge_id?: number;
          expires_at?: string | null;
          id?: never;
          settle_transaction_id?: number | null;
          settled_at?: string | null;
          status?: string;
          transaction_id?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'challenge_prizes_challenge_id_fkey';
            columns: ['challenge_id'];
            isOneToOne: false;
            referencedRelation: 'challenges';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'challenge_prizes_settle_transaction_id_fkey';
            columns: ['settle_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'challenge_prizes_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'challenge_prizes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      challenge_tasks: {
        Row: {
          challenge_id: number;
          position: number;
          target: number;
          template: string;
        };
        Insert: {
          challenge_id: number;
          position: number;
          target: number;
          template: string;
        };
        Update: {
          challenge_id?: number;
          position?: number;
          target?: number;
          template?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'challenge_tasks_challenge_id_fkey';
            columns: ['challenge_id'];
            isOneToOne: false;
            referencedRelation: 'challenges';
            referencedColumns: ['id'];
          },
        ];
      };
      challenges: {
        Row: {
          budget: number | null;
          closed_at: string | null;
          created_at: string;
          created_by: string;
          description_ar: string;
          description_en: string;
          ends_at: string;
          icon: string;
          id: number;
          max_winners: number | null;
          published_at: string | null;
          repeat: string;
          repeated_from: number | null;
          reward: number;
          segment: string;
          segment_value: string | null;
          starts_at: string;
          status: string;
          title_ar: string;
          title_en: string;
          updated_at: string;
        };
        Insert: {
          budget?: number | null;
          closed_at?: string | null;
          created_at?: string;
          created_by: string;
          description_ar?: string;
          description_en?: string;
          ends_at: string;
          icon: string;
          id?: never;
          max_winners?: number | null;
          published_at?: string | null;
          repeat: string;
          repeated_from?: number | null;
          reward: number;
          segment: string;
          segment_value?: string | null;
          starts_at: string;
          status?: string;
          title_ar: string;
          title_en: string;
          updated_at?: string;
        };
        Update: {
          budget?: number | null;
          closed_at?: string | null;
          created_at?: string;
          created_by?: string;
          description_ar?: string;
          description_en?: string;
          ends_at?: string;
          icon?: string;
          id?: never;
          max_winners?: number | null;
          published_at?: string | null;
          repeat?: string;
          repeated_from?: number | null;
          reward?: number;
          segment?: string;
          segment_value?: string | null;
          starts_at?: string;
          status?: string;
          title_ar?: string;
          title_en?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'challenges_repeated_from_fkey';
            columns: ['repeated_from'];
            isOneToOne: true;
            referencedRelation: 'challenges';
            referencedColumns: ['id'];
          },
        ];
      };
      competition_actions: {
        Row: {
          action: string;
          competition_id: number;
          created_at: string;
          created_by: string;
          request_id: string;
        };
        Insert: {
          action: string;
          competition_id: number;
          created_at?: string;
          created_by: string;
          request_id: string;
        };
        Update: {
          action?: string;
          competition_id?: number;
          created_at?: string;
          created_by?: string;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'competition_actions_competition_id_fkey';
            columns: ['competition_id'];
            isOneToOne: false;
            referencedRelation: 'competitions';
            referencedColumns: ['id'];
          },
        ];
      };
      competition_entries: {
        Row: {
          available: number;
          competition_id: number;
          exclude_reason: string | null;
          excluded_at: string | null;
          final_balance: number | null;
          id: number;
          in_trades: number;
          joined_at: string;
          trades: number | null;
          user_id: string;
        };
        Insert: {
          available: number;
          competition_id: number;
          exclude_reason?: string | null;
          excluded_at?: string | null;
          final_balance?: number | null;
          id?: never;
          in_trades: number;
          joined_at?: string;
          trades?: number | null;
          user_id: string;
        };
        Update: {
          available?: number;
          competition_id?: number;
          exclude_reason?: string | null;
          excluded_at?: string | null;
          final_balance?: number | null;
          id?: never;
          in_trades?: number;
          joined_at?: string;
          trades?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'competition_entries_competition_id_fkey';
            columns: ['competition_id'];
            isOneToOne: false;
            referencedRelation: 'competitions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'competition_entries_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'demo_accounts';
            referencedColumns: ['user_id'];
          },
        ];
      };
      competition_places: {
        Row: {
          amount: number;
          competition_id: number;
          place: number;
        };
        Insert: {
          amount: number;
          competition_id: number;
          place: number;
        };
        Update: {
          amount?: number;
          competition_id?: number;
          place?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'competition_places_competition_id_fkey';
            columns: ['competition_id'];
            isOneToOne: false;
            referencedRelation: 'competitions';
            referencedColumns: ['id'];
          },
        ];
      };
      competitions: {
        Row: {
          created_at: string;
          created_by: string;
          description_ar: string;
          description_en: string;
          ended_at: string | null;
          ends_at: string;
          id: number;
          join_until: string;
          min_trades: number;
          paid_at: string | null;
          published_at: string | null;
          repeated_from: number | null;
          repeats_monthly: boolean;
          start_balance: number;
          starts_at: string;
          status: string;
          title_ar: string;
          title_en: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by: string;
          description_ar?: string;
          description_en?: string;
          ended_at?: string | null;
          ends_at: string;
          id?: never;
          join_until: string;
          min_trades: number;
          paid_at?: string | null;
          published_at?: string | null;
          repeated_from?: number | null;
          repeats_monthly?: boolean;
          start_balance: number;
          starts_at: string;
          status?: string;
          title_ar: string;
          title_en: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          description_ar?: string;
          description_en?: string;
          ended_at?: string | null;
          ends_at?: string;
          id?: never;
          join_until?: string;
          min_trades?: number;
          paid_at?: string | null;
          published_at?: string | null;
          repeated_from?: number | null;
          repeats_monthly?: boolean;
          start_balance?: number;
          starts_at?: string;
          status?: string;
          title_ar?: string;
          title_en?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'competitions_repeated_from_fkey';
            columns: ['repeated_from'];
            isOneToOne: true;
            referencedRelation: 'competitions';
            referencedColumns: ['id'];
          },
        ];
      };
      demo_accounts: {
        Row: {
          available: number;
          created_at: string;
          in_trades: number;
          last_reset_at: string | null;
          period_started_at: string;
          user_id: string;
        };
        Insert: {
          available: number;
          created_at?: string;
          in_trades: number;
          last_reset_at?: string | null;
          period_started_at: string;
          user_id: string;
        };
        Update: {
          available?: number;
          created_at?: string;
          in_trades?: number;
          last_reset_at?: string | null;
          period_started_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_accounts_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      demo_auto_participation: {
        Row: {
          enabled: boolean;
          enabled_at: string | null;
          instruments: string[] | null;
          percent: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          enabled: boolean;
          enabled_at?: string | null;
          instruments?: string[] | null;
          percent: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          enabled?: boolean;
          enabled_at?: string | null;
          instruments?: string[] | null;
          percent?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_auto_participation_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'demo_accounts';
            referencedColumns: ['user_id'];
          },
        ];
      };
      demo_auto_runs: {
        Row: {
          ran_at: string;
          trade_id: number;
        };
        Insert: {
          ran_at?: string;
          trade_id: number;
        };
        Update: {
          ran_at?: string;
          trade_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_auto_runs_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: true;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      demo_instruments: {
        Row: {
          enabled: boolean;
          max_leverage: number | null;
          max_margin: number | null;
          min_margin: number | null;
          request_id: string | null;
          spread_percent: number | null;
          symbol: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          enabled?: boolean;
          max_leverage?: number | null;
          max_margin?: number | null;
          min_margin?: number | null;
          request_id?: string | null;
          spread_percent?: number | null;
          symbol: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          enabled?: boolean;
          max_leverage?: number | null;
          max_margin?: number | null;
          min_margin?: number | null;
          request_id?: string | null;
          spread_percent?: number | null;
          symbol?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_instruments_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: true;
            referencedRelation: 'instruments';
            referencedColumns: ['key'];
          },
        ];
      };
      demo_markets: {
        Row: {
          candle_through: string | null;
          price: number;
          price_at: string;
          symbol: string;
        };
        Insert: {
          candle_through?: string | null;
          price: number;
          price_at: string;
          symbol: string;
        };
        Update: {
          candle_through?: string | null;
          price?: number;
          price_at?: string;
          symbol?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_markets_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: true;
            referencedRelation: 'demo_instruments';
            referencedColumns: ['symbol'];
          },
        ];
      };
      demo_orders: {
        Row: {
          competition_entry_id: number | null;
          ended_at: string | null;
          expires_at: string | null;
          id: number;
          level: number;
          leverage: number;
          margin: number;
          order_type: string;
          placed_at: string;
          request_id: string;
          side: string;
          spread_percent: number;
          status: string;
          stop_loss: number | null;
          stop_out_percent: number;
          symbol: string;
          take_profit: number | null;
          user_id: string;
        };
        Insert: {
          competition_entry_id?: number | null;
          ended_at?: string | null;
          expires_at?: string | null;
          id?: never;
          level: number;
          leverage: number;
          margin: number;
          order_type: string;
          placed_at?: string;
          request_id: string;
          side: string;
          spread_percent: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent: number;
          symbol: string;
          take_profit?: number | null;
          user_id: string;
        };
        Update: {
          competition_entry_id?: number | null;
          ended_at?: string | null;
          expires_at?: string | null;
          id?: never;
          level?: number;
          leverage?: number;
          margin?: number;
          order_type?: string;
          placed_at?: string;
          request_id?: string;
          side?: string;
          spread_percent?: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent?: number;
          symbol?: string;
          take_profit?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_orders_competition_entry_id_fkey';
            columns: ['competition_entry_id'];
            isOneToOne: false;
            referencedRelation: 'competition_entries';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_orders_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'demo_instruments';
            referencedColumns: ['symbol'];
          },
          {
            foreignKeyName: 'demo_orders_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'demo_accounts';
            referencedColumns: ['user_id'];
          },
        ];
      };
      demo_participations: {
        Row: {
          amount: number;
          fee: number | null;
          fee_percent: number;
          id: number;
          joined_at: string;
          loss: number | null;
          profit: number | null;
          request_id: string | null;
          result_percent: number | null;
          returned: number | null;
          settled_at: string | null;
          source: string;
          status: string;
          trade_id: number;
          user_id: string;
        };
        Insert: {
          amount: number;
          fee?: number | null;
          fee_percent: number;
          id?: never;
          joined_at?: string;
          loss?: number | null;
          profit?: number | null;
          request_id?: string | null;
          result_percent?: number | null;
          returned?: number | null;
          settled_at?: string | null;
          source: string;
          status?: string;
          trade_id: number;
          user_id: string;
        };
        Update: {
          amount?: number;
          fee?: number | null;
          fee_percent?: number;
          id?: never;
          joined_at?: string;
          loss?: number | null;
          profit?: number | null;
          request_id?: string | null;
          result_percent?: number | null;
          returned?: number | null;
          settled_at?: string | null;
          source?: string;
          status?: string;
          trade_id?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_participations_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_participations_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'demo_accounts';
            referencedColumns: ['user_id'];
          },
        ];
      };
      demo_position_closes: {
        Row: {
          created_at: string;
          id: number;
          margin: number;
          pnl: number;
          position_id: number;
          price: number;
          reason: string;
          request_id: string | null;
          size: number;
        };
        Insert: {
          created_at?: string;
          id?: never;
          margin: number;
          pnl: number;
          position_id: number;
          price: number;
          reason: string;
          request_id?: string | null;
          size: number;
        };
        Update: {
          created_at?: string;
          id?: never;
          margin?: number;
          pnl?: number;
          position_id?: number;
          price?: number;
          reason?: string;
          request_id?: string | null;
          size?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_position_closes_position_id_fkey';
            columns: ['position_id'];
            isOneToOne: false;
            referencedRelation: 'demo_positions';
            referencedColumns: ['id'];
          },
        ];
      };
      demo_positions: {
        Row: {
          close_reason: string | null;
          closed_at: string | null;
          competition_entry_id: number | null;
          entry_price: number;
          id: number;
          initial_margin: number;
          levels_at: string;
          leverage: number;
          margin: number;
          note: string | null;
          opened_at: string;
          order_id: number | null;
          request_id: string;
          side: string;
          size: number;
          spread_percent: number;
          status: string;
          stop_loss: number | null;
          stop_out_percent: number;
          stop_out_price: number;
          symbol: string;
          take_profit: number | null;
          user_id: string;
        };
        Insert: {
          close_reason?: string | null;
          closed_at?: string | null;
          competition_entry_id?: number | null;
          entry_price: number;
          id?: never;
          initial_margin: number;
          levels_at?: string;
          leverage: number;
          margin: number;
          note?: string | null;
          opened_at?: string;
          order_id?: number | null;
          request_id: string;
          side: string;
          size: number;
          spread_percent: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent: number;
          stop_out_price: number;
          symbol: string;
          take_profit?: number | null;
          user_id: string;
        };
        Update: {
          close_reason?: string | null;
          closed_at?: string | null;
          competition_entry_id?: number | null;
          entry_price?: number;
          id?: never;
          initial_margin?: number;
          levels_at?: string;
          leverage?: number;
          margin?: number;
          note?: string | null;
          opened_at?: string;
          order_id?: number | null;
          request_id?: string;
          side?: string;
          size?: number;
          spread_percent?: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent?: number;
          stop_out_price?: number;
          symbol?: string;
          take_profit?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_positions_competition_entry_id_fkey';
            columns: ['competition_entry_id'];
            isOneToOne: false;
            referencedRelation: 'competition_entries';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_positions_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: true;
            referencedRelation: 'demo_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_positions_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'demo_instruments';
            referencedColumns: ['symbol'];
          },
          {
            foreignKeyName: 'demo_positions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'demo_accounts';
            referencedColumns: ['user_id'];
          },
        ];
      };
      demo_transactions: {
        Row: {
          available_change: number;
          competition_entry_id: number | null;
          created_at: string;
          dedupe_key: string;
          house_change: number;
          id: number;
          in_trades_change: number;
          kind: string;
          order_id: number | null;
          participation_id: number | null;
          position_id: number | null;
          user_id: string;
        };
        Insert: {
          available_change: number;
          competition_entry_id?: number | null;
          created_at?: string;
          dedupe_key: string;
          house_change: number;
          id?: never;
          in_trades_change: number;
          kind: string;
          order_id?: number | null;
          participation_id?: number | null;
          position_id?: number | null;
          user_id: string;
        };
        Update: {
          available_change?: number;
          competition_entry_id?: number | null;
          created_at?: string;
          dedupe_key?: string;
          house_change?: number;
          id?: never;
          in_trades_change?: number;
          kind?: string;
          order_id?: number | null;
          participation_id?: number | null;
          position_id?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'demo_transactions_competition_entry_id_fkey';
            columns: ['competition_entry_id'];
            isOneToOne: false;
            referencedRelation: 'competition_entries';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_transactions_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'demo_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_transactions_participation';
            columns: ['participation_id'];
            isOneToOne: false;
            referencedRelation: 'demo_participations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_transactions_position_id_fkey';
            columns: ['position_id'];
            isOneToOne: false;
            referencedRelation: 'demo_positions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'demo_transactions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'demo_accounts';
            referencedColumns: ['user_id'];
          },
        ];
      };
      deposit_addresses: {
        Row: {
          address: string;
          assigned_at: string | null;
          created_at: string;
          currency: string;
          derivation_index: number;
          id: number;
          provider: string;
          user_id: string | null;
        };
        Insert: {
          address: string;
          assigned_at?: string | null;
          created_at?: string;
          currency: string;
          derivation_index: number;
          id?: never;
          provider: string;
          user_id?: string | null;
        };
        Update: {
          address?: string;
          assigned_at?: string | null;
          created_at?: string;
          currency?: string;
          derivation_index?: number;
          id?: never;
          provider?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'deposit_addresses_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      deposits: {
        Row: {
          address: string;
          amount: number | null;
          created_at: string;
          currency: string;
          fee: number | null;
          hold_reason: string | null;
          id: number;
          ledger_transaction_id: number | null;
          provider: string;
          provider_payment_id: string;
          received_at: string | null;
          release_reason: string | null;
          release_transaction_id: number | null;
          released_at: string | null;
          released_by: string | null;
          reported_amount: string;
          status: string;
          tx_hash: string | null;
          user_id: string | null;
        };
        Insert: {
          address: string;
          amount?: number | null;
          created_at?: string;
          currency: string;
          fee?: number | null;
          hold_reason?: string | null;
          id?: never;
          ledger_transaction_id?: number | null;
          provider: string;
          provider_payment_id: string;
          received_at?: string | null;
          release_reason?: string | null;
          release_transaction_id?: number | null;
          released_at?: string | null;
          released_by?: string | null;
          reported_amount: string;
          status: string;
          tx_hash?: string | null;
          user_id?: string | null;
        };
        Update: {
          address?: string;
          amount?: number | null;
          created_at?: string;
          currency?: string;
          fee?: number | null;
          hold_reason?: string | null;
          id?: never;
          ledger_transaction_id?: number | null;
          provider?: string;
          provider_payment_id?: string;
          received_at?: string | null;
          release_reason?: string | null;
          release_transaction_id?: number | null;
          released_at?: string | null;
          released_by?: string | null;
          reported_amount?: string;
          status?: string;
          tx_hash?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'deposits_ledger_transaction_id_fkey';
            columns: ['ledger_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'deposits_release_transaction_id_fkey';
            columns: ['release_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'deposits_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      device_flag_reviews: {
        Row: {
          id: number;
          kind: string;
          reason: string;
          request_id: string;
          reviewed_at: string;
          reviewed_by: string;
          subject: string;
          user_id: string;
        };
        Insert: {
          id?: never;
          kind: string;
          reason: string;
          request_id: string;
          reviewed_at?: string;
          reviewed_by: string;
          subject: string;
          user_id: string;
        };
        Update: {
          id?: never;
          kind?: string;
          reason?: string;
          request_id?: string;
          reviewed_at?: string;
          reviewed_by?: string;
          subject?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'device_flag_reviews_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'device_flag_reviews_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      device_sightings: {
        Row: {
          country: string | null;
          device_id: number;
          fingerprint_hash: string | null;
          id: number;
          ip: unknown;
          ip_cleared_at: string | null;
          seen_at: string;
          seen_on: string;
          user_id: string;
        };
        Insert: {
          country?: string | null;
          device_id: number;
          fingerprint_hash?: string | null;
          id?: never;
          ip?: unknown;
          ip_cleared_at?: string | null;
          seen_at?: string;
          seen_on: string;
          user_id: string;
        };
        Update: {
          country?: string | null;
          device_id?: number;
          fingerprint_hash?: string | null;
          id?: never;
          ip?: unknown;
          ip_cleared_at?: string | null;
          seen_at?: string;
          seen_on?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'device_sightings_device_id_fkey';
            columns: ['device_id'];
            isOneToOne: false;
            referencedRelation: 'devices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'device_sightings_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      devices: {
        Row: {
          device_hash: string;
          first_seen_at: string;
          id: number;
        };
        Insert: {
          device_hash: string;
          first_seen_at?: string;
          id?: never;
        };
        Update: {
          device_hash?: string;
          first_seen_at?: string;
          id?: never;
        };
        Relationships: [];
      };
      email_challenges: {
        Row: {
          attempts: number;
          code_hash: string;
          confirmed_at: string | null;
          created_at: string;
          expires_at: string;
          id: number;
          purpose: string;
          target_id: number;
          user_id: string;
        };
        Insert: {
          attempts?: number;
          code_hash: string;
          confirmed_at?: string | null;
          created_at?: string;
          expires_at: string;
          id?: never;
          purpose: string;
          target_id: number;
          user_id: string;
        };
        Update: {
          attempts?: number;
          code_hash?: string;
          confirmed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: never;
          purpose?: string;
          target_id?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      feature_requirements: {
        Row: {
          feature: string;
          setting_key: string;
        };
        Insert: {
          feature: string;
          setting_key: string;
        };
        Update: {
          feature?: string;
          setting_key?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'feature_requirements_setting_key_fkey';
            columns: ['setting_key'];
            isOneToOne: false;
            referencedRelation: 'settings';
            referencedColumns: ['key'];
          },
        ];
      };
      house_acknowledgements: {
        Row: {
          accepted_at: string;
          user_id: string;
          version: number;
        };
        Insert: {
          accepted_at?: string;
          user_id: string;
          version: number;
        };
        Update: {
          accepted_at?: string;
          user_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'house_acknowledgements_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_acknowledgements_version_fkey';
            columns: ['version'];
            isOneToOne: false;
            referencedRelation: 'house_disclosures';
            referencedColumns: ['version'];
          },
        ];
      };
      house_actions: {
        Row: {
          action: string;
          actor: string | null;
          created_at: string;
          detail: Json;
          id: number;
          reason: string;
          request_id: string | null;
          symbol: string | null;
        };
        Insert: {
          action: string;
          actor?: string | null;
          created_at?: string;
          detail?: Json;
          id?: never;
          reason: string;
          request_id?: string | null;
          symbol?: string | null;
        };
        Update: {
          action?: string;
          actor?: string | null;
          created_at?: string;
          detail?: Json;
          id?: never;
          reason?: string;
          request_id?: string | null;
          symbol?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'house_actions_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
        ];
      };
      house_alerts: {
        Row: {
          ended_at: string | null;
          id: number;
          kind: string;
          level: string;
          started_at: string;
          symbol: string | null;
        };
        Insert: {
          ended_at?: string | null;
          id?: never;
          kind: string;
          level: string;
          started_at?: string;
          symbol?: string | null;
        };
        Update: {
          ended_at?: string | null;
          id?: never;
          kind?: string;
          level?: string;
          started_at?: string;
          symbol?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'house_alerts_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
        ];
      };
      house_candles: {
        Row: {
          binance_close: number;
          binance_high: number;
          binance_low: number;
          binance_open: number;
          id: number;
          joint_high: number;
          joint_low: number;
          joint_open: number;
          opened_at: string;
          second_close: number;
          second_high: number;
          second_low: number;
          second_open: number;
          second_source: string;
          symbol: string;
        };
        Insert: {
          binance_close: number;
          binance_high: number;
          binance_low: number;
          binance_open: number;
          id?: never;
          joint_high: number;
          joint_low: number;
          joint_open: number;
          opened_at: string;
          second_close: number;
          second_high: number;
          second_low: number;
          second_open: number;
          second_source: string;
          symbol: string;
        };
        Update: {
          binance_close?: number;
          binance_high?: number;
          binance_low?: number;
          binance_open?: number;
          id?: never;
          joint_high?: number;
          joint_low?: number;
          joint_open?: number;
          opened_at?: string;
          second_close?: number;
          second_high?: number;
          second_low?: number;
          second_open?: number;
          second_source?: string;
          symbol?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'house_candles_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
        ];
      };
      house_config: {
        Row: {
          appropriateness_quiz: number | null;
          id: boolean;
          second_source: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          appropriateness_quiz?: number | null;
          id?: boolean;
          second_source?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          appropriateness_quiz?: number | null;
          id?: boolean;
          second_source?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'house_config_appropriateness_quiz_fkey';
            columns: ['appropriateness_quiz'];
            isOneToOne: false;
            referencedRelation: 'academy_quizzes';
            referencedColumns: ['id'];
          },
        ];
      };
      house_corrections: {
        Row: {
          close_id: number;
          created_at: string;
          created_by: string;
          difference: number;
          evidence: string;
          house_bears: number;
          id: number;
          market_entry: number | null;
          market_exit: number | null;
          moved: number;
          new_entry: number;
          new_exit: number;
          new_pnl: number;
          old_entry: number;
          old_exit: number;
          old_pnl: number;
          position_id: number;
          reason: string;
          request_id: string;
          transaction_id: number | null;
          user_id: string;
        };
        Insert: {
          close_id: number;
          created_at?: string;
          created_by: string;
          difference: number;
          evidence: string;
          house_bears: number;
          id?: never;
          market_entry?: number | null;
          market_exit?: number | null;
          moved: number;
          new_entry: number;
          new_exit: number;
          new_pnl: number;
          old_entry: number;
          old_exit: number;
          old_pnl: number;
          position_id: number;
          reason: string;
          request_id: string;
          transaction_id?: number | null;
          user_id: string;
        };
        Update: {
          close_id?: number;
          created_at?: string;
          created_by?: string;
          difference?: number;
          evidence?: string;
          house_bears?: number;
          id?: never;
          market_entry?: number | null;
          market_exit?: number | null;
          moved?: number;
          new_entry?: number;
          new_exit?: number;
          new_pnl?: number;
          old_entry?: number;
          old_exit?: number;
          old_pnl?: number;
          position_id?: number;
          reason?: string;
          request_id?: string;
          transaction_id?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'house_corrections_close_id_fkey';
            columns: ['close_id'];
            isOneToOne: true;
            referencedRelation: 'house_position_closes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_corrections_position_id_fkey';
            columns: ['position_id'];
            isOneToOne: false;
            referencedRelation: 'house_positions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_corrections_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_corrections_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      house_daily_checks: {
        Row: {
          assets: number;
          checked_at: string;
          day: string;
          problems: string[];
          reserve: number;
          unrealised: number;
          user_balances: number;
        };
        Insert: {
          assets: number;
          checked_at?: string;
          day: string;
          problems?: string[];
          reserve: number;
          unrealised: number;
          user_balances: number;
        };
        Update: {
          assets?: number;
          checked_at?: string;
          day?: string;
          problems?: string[];
          reserve?: number;
          unrealised?: number;
          user_balances?: number;
        };
        Relationships: [];
      };
      house_disclosures: {
        Row: {
          body_ar: string;
          body_en: string;
          published_at: string;
          published_by: string;
          request_id: string;
          version: number;
        };
        Insert: {
          body_ar: string;
          body_en: string;
          published_at?: string;
          published_by: string;
          request_id: string;
          version: number;
        };
        Update: {
          body_ar?: string;
          body_en?: string;
          published_at?: string;
          published_by?: string;
          request_id?: string;
          version?: number;
        };
        Relationships: [];
      };
      house_instruments: {
        Row: {
          enabled: boolean;
          exposure_cap: number | null;
          max_leverage: number | null;
          max_margin: number | null;
          min_margin: number | null;
          request_id: string | null;
          spread_percent: number | null;
          symbol: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          enabled?: boolean;
          exposure_cap?: number | null;
          max_leverage?: number | null;
          max_margin?: number | null;
          min_margin?: number | null;
          request_id?: string | null;
          spread_percent?: number | null;
          symbol: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          enabled?: boolean;
          exposure_cap?: number | null;
          max_leverage?: number | null;
          max_margin?: number | null;
          min_margin?: number | null;
          request_id?: string | null;
          spread_percent?: number | null;
          symbol?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'house_instruments_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: true;
            referencedRelation: 'instruments';
            referencedColumns: ['key'];
          },
        ];
      };
      house_maintenance: {
        Row: {
          cancel_reason: string | null;
          cancelled_at: string | null;
          created_at: string;
          created_by: string | null;
          ends_at: string;
          id: number;
          reason: string;
          starts_at: string;
        };
        Insert: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          ends_at: string;
          id?: never;
          reason: string;
          starts_at: string;
        };
        Update: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          ends_at?: string;
          id?: never;
          reason?: string;
          starts_at?: string;
        };
        Relationships: [];
      };
      house_markets: {
        Row: {
          agreed_at: string | null;
          agreed_price: number | null;
          candle_through: string | null;
          checked_at: string;
          primary_at: string | null;
          primary_price: number | null;
          problem: string | null;
          second_at: string | null;
          second_price: number | null;
          second_source: string | null;
          symbol: string;
        };
        Insert: {
          agreed_at?: string | null;
          agreed_price?: number | null;
          candle_through?: string | null;
          checked_at: string;
          primary_at?: string | null;
          primary_price?: number | null;
          problem?: string | null;
          second_at?: string | null;
          second_price?: number | null;
          second_source?: string | null;
          symbol: string;
        };
        Update: {
          agreed_at?: string | null;
          agreed_price?: number | null;
          candle_through?: string | null;
          checked_at?: string;
          primary_at?: string | null;
          primary_price?: number | null;
          problem?: string | null;
          second_at?: string | null;
          second_price?: number | null;
          second_source?: string | null;
          symbol?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'house_markets_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: true;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
        ];
      };
      house_orders: {
        Row: {
          ended_at: string | null;
          expires_at: string | null;
          id: number;
          level: number;
          leverage: number;
          margin: number;
          order_type: string;
          place_check_id: number;
          placed_at: string;
          request_id: string;
          side: string;
          spread_percent: number;
          status: string;
          stop_loss: number | null;
          stop_out_percent: number;
          symbol: string;
          take_profit: number | null;
          user_id: string;
        };
        Insert: {
          ended_at?: string | null;
          expires_at?: string | null;
          id?: never;
          level: number;
          leverage: number;
          margin: number;
          order_type: string;
          place_check_id: number;
          placed_at?: string;
          request_id: string;
          side: string;
          spread_percent: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent: number;
          symbol: string;
          take_profit?: number | null;
          user_id: string;
        };
        Update: {
          ended_at?: string | null;
          expires_at?: string | null;
          id?: never;
          level?: number;
          leverage?: number;
          margin?: number;
          order_type?: string;
          place_check_id?: number;
          placed_at?: string;
          request_id?: string;
          side?: string;
          spread_percent?: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent?: number;
          symbol?: string;
          take_profit?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'house_orders_place_check_id_fkey';
            columns: ['place_check_id'];
            isOneToOne: false;
            referencedRelation: 'house_price_checks';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_orders_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
          {
            foreignKeyName: 'house_orders_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      house_outages: {
        Row: {
          alerted_at: string | null;
          ended_at: string | null;
          id: number;
          problem: string;
          started_at: string;
          symbol: string;
        };
        Insert: {
          alerted_at?: string | null;
          ended_at?: string | null;
          id?: never;
          problem: string;
          started_at?: string;
          symbol: string;
        };
        Update: {
          alerted_at?: string | null;
          ended_at?: string | null;
          id?: never;
          problem?: string;
          started_at?: string;
          symbol?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'house_outages_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
        ];
      };
      house_position_closes: {
        Row: {
          candle_id: number | null;
          created_at: string;
          id: number;
          margin: number;
          pnl: number;
          position_id: number;
          price: number;
          price_check_id: number | null;
          reason: string;
          request_id: string | null;
          size: number;
          transaction_id: number | null;
        };
        Insert: {
          candle_id?: number | null;
          created_at?: string;
          id?: never;
          margin: number;
          pnl: number;
          position_id: number;
          price: number;
          price_check_id?: number | null;
          reason: string;
          request_id?: string | null;
          size: number;
          transaction_id?: number | null;
        };
        Update: {
          candle_id?: number | null;
          created_at?: string;
          id?: never;
          margin?: number;
          pnl?: number;
          position_id?: number;
          price?: number;
          price_check_id?: number | null;
          reason?: string;
          request_id?: string | null;
          size?: number;
          transaction_id?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'house_position_closes_candle_id_fkey';
            columns: ['candle_id'];
            isOneToOne: false;
            referencedRelation: 'house_candles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_position_closes_position_id_fkey';
            columns: ['position_id'];
            isOneToOne: false;
            referencedRelation: 'house_positions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_position_closes_price_check_id_fkey';
            columns: ['price_check_id'];
            isOneToOne: false;
            referencedRelation: 'house_price_checks';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_position_closes_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
        ];
      };
      house_positions: {
        Row: {
          close_reason: string | null;
          closed_at: string | null;
          entry_price: number;
          id: number;
          initial_margin: number;
          levels_at: string;
          leverage: number;
          margin: number;
          margin_called_at: string | null;
          max_deviation_percent: number | null;
          open_candle_id: number | null;
          open_check_id: number | null;
          opened_at: string;
          order_id: number | null;
          request_id: string;
          shown_price: number | null;
          side: string;
          size: number;
          spread_percent: number;
          status: string;
          stop_loss: number | null;
          stop_out_percent: number;
          stop_out_price: number;
          symbol: string;
          take_profit: number | null;
          user_id: string;
        };
        Insert: {
          close_reason?: string | null;
          closed_at?: string | null;
          entry_price: number;
          id?: never;
          initial_margin: number;
          levels_at?: string;
          leverage: number;
          margin: number;
          margin_called_at?: string | null;
          max_deviation_percent?: number | null;
          open_candle_id?: number | null;
          open_check_id?: number | null;
          opened_at?: string;
          order_id?: number | null;
          request_id: string;
          shown_price?: number | null;
          side: string;
          size: number;
          spread_percent: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent: number;
          stop_out_price: number;
          symbol: string;
          take_profit?: number | null;
          user_id: string;
        };
        Update: {
          close_reason?: string | null;
          closed_at?: string | null;
          entry_price?: number;
          id?: never;
          initial_margin?: number;
          levels_at?: string;
          leverage?: number;
          margin?: number;
          margin_called_at?: string | null;
          max_deviation_percent?: number | null;
          open_candle_id?: number | null;
          open_check_id?: number | null;
          opened_at?: string;
          order_id?: number | null;
          request_id?: string;
          shown_price?: number | null;
          side?: string;
          size?: number;
          spread_percent?: number;
          status?: string;
          stop_loss?: number | null;
          stop_out_percent?: number;
          stop_out_price?: number;
          symbol?: string;
          take_profit?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'house_positions_open_candle_id_fkey';
            columns: ['open_candle_id'];
            isOneToOne: false;
            referencedRelation: 'house_candles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_positions_open_check_id_fkey';
            columns: ['open_check_id'];
            isOneToOne: false;
            referencedRelation: 'house_price_checks';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_positions_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: true;
            referencedRelation: 'house_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'house_positions_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
          {
            foreignKeyName: 'house_positions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      house_price_checks: {
        Row: {
          agreed_price: number | null;
          checked_at: string;
          id: number;
          max_age_seconds: number | null;
          primary_at: string | null;
          primary_price: number | null;
          problem: string | null;
          purpose: string;
          second_at: string | null;
          second_price: number | null;
          second_source: string | null;
          symbol: string;
          tolerance_percent: number | null;
        };
        Insert: {
          agreed_price?: number | null;
          checked_at?: string;
          id?: never;
          max_age_seconds?: number | null;
          primary_at?: string | null;
          primary_price?: number | null;
          problem?: string | null;
          purpose: string;
          second_at?: string | null;
          second_price?: number | null;
          second_source?: string | null;
          symbol: string;
          tolerance_percent?: number | null;
        };
        Update: {
          agreed_price?: number | null;
          checked_at?: string;
          id?: never;
          max_age_seconds?: number | null;
          primary_at?: string | null;
          primary_price?: number | null;
          problem?: string | null;
          purpose?: string;
          second_at?: string | null;
          second_price?: number | null;
          second_source?: string | null;
          symbol?: string;
          tolerance_percent?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'house_price_checks_symbol_fkey';
            columns: ['symbol'];
            isOneToOne: false;
            referencedRelation: 'house_instruments';
            referencedColumns: ['symbol'];
          },
        ];
      };
      house_state: {
        Row: {
          auto_reduce_only: boolean;
          auto_reduce_only_symbols: string[];
          id: boolean;
          kill_on: boolean;
          master_on: boolean;
          reduce_only: boolean;
          reduce_only_symbols: string[];
          updated_at: string;
        };
        Insert: {
          auto_reduce_only?: boolean;
          auto_reduce_only_symbols?: string[];
          id?: boolean;
          kill_on?: boolean;
          master_on?: boolean;
          reduce_only?: boolean;
          reduce_only_symbols?: string[];
          updated_at?: string;
        };
        Update: {
          auto_reduce_only?: boolean;
          auto_reduce_only_symbols?: string[];
          id?: boolean;
          kill_on?: boolean;
          master_on?: boolean;
          reduce_only?: boolean;
          reduce_only_symbols?: string[];
          updated_at?: string;
        };
        Relationships: [];
      };
      instruments: {
        Row: {
          category: string;
          is_enabled: boolean;
          key: string;
          sort_order: number;
        };
        Insert: {
          category: string;
          is_enabled?: boolean;
          key: string;
          sort_order: number;
        };
        Update: {
          category?: string;
          is_enabled?: boolean;
          key?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      joining_rewards: {
        Row: {
          amount: number;
          created_at: string;
          flags: string[];
          id: number;
          referee_id: string;
          referrer_id: string;
          release_at: string | null;
          review_decision: string | null;
          review_reason: string | null;
          review_request_id: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          settle_transaction_id: number | null;
          settled_at: string | null;
          status: string;
          trade_id: number | null;
          transaction_id: number | null;
          unpaid_reason: string | null;
        };
        Insert: {
          amount: number;
          created_at?: string;
          flags?: string[];
          id?: never;
          referee_id: string;
          referrer_id: string;
          release_at?: string | null;
          review_decision?: string | null;
          review_reason?: string | null;
          review_request_id?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          settle_transaction_id?: number | null;
          settled_at?: string | null;
          status: string;
          trade_id?: number | null;
          transaction_id?: number | null;
          unpaid_reason?: string | null;
        };
        Update: {
          amount?: number;
          created_at?: string;
          flags?: string[];
          id?: never;
          referee_id?: string;
          referrer_id?: string;
          release_at?: string | null;
          review_decision?: string | null;
          review_reason?: string | null;
          review_request_id?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          settle_transaction_id?: number | null;
          settled_at?: string | null;
          status?: string;
          trade_id?: number | null;
          transaction_id?: number | null;
          unpaid_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'joining_rewards_referee_id_fkey';
            columns: ['referee_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'joining_rewards_referrer_id_fkey';
            columns: ['referrer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'joining_rewards_settle_transaction_id_fkey';
            columns: ['settle_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'joining_rewards_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'joining_rewards_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
        ];
      };
      kyc_document_views: {
        Row: {
          document_id: number;
          id: number;
          viewed_at: string;
          viewer: string;
        };
        Insert: {
          document_id: number;
          id?: never;
          viewed_at?: string;
          viewer: string;
        };
        Update: {
          document_id?: number;
          id?: never;
          viewed_at?: string;
          viewer?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'kyc_document_views_document_id_fkey';
            columns: ['document_id'];
            isOneToOne: false;
            referencedRelation: 'kyc_documents';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'kyc_document_views_viewer_fkey';
            columns: ['viewer'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      kyc_documents: {
        Row: {
          id: number;
          kind: string;
          object_path: string;
          submission_id: number;
        };
        Insert: {
          id?: never;
          kind: string;
          object_path: string;
          submission_id: number;
        };
        Update: {
          id?: never;
          kind?: string;
          object_path?: string;
          submission_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'kyc_documents_submission_id_fkey';
            columns: ['submission_id'];
            isOneToOne: false;
            referencedRelation: 'kyc_submissions';
            referencedColumns: ['id'];
          },
        ];
      };
      kyc_status: {
        Row: {
          reason: string | null;
          status: string;
          submission_id: number | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          reason?: string | null;
          status: string;
          submission_id?: number | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          reason?: string | null;
          status?: string;
          submission_id?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'kyc_status_submission_id_fkey';
            columns: ['submission_id'];
            isOneToOne: false;
            referencedRelation: 'kyc_submissions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'kyc_status_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      kyc_submissions: {
        Row: {
          birth_date: string;
          country: string;
          created_at: string;
          document_type: string;
          folder: string;
          full_name: string;
          id: number;
          id_number_hash: string;
          id_number_last4: string;
          request_id: string;
          review_reason: string | null;
          review_request_id: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          revoke_reason: string | null;
          revoke_request_id: string | null;
          revoked_at: string | null;
          revoked_by: string | null;
          status: string;
          user_id: string;
        };
        Insert: {
          birth_date: string;
          country: string;
          created_at?: string;
          document_type: string;
          folder: string;
          full_name: string;
          id?: never;
          id_number_hash: string;
          id_number_last4: string;
          request_id: string;
          review_reason?: string | null;
          review_request_id?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          revoke_reason?: string | null;
          revoke_request_id?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          birth_date?: string;
          country?: string;
          created_at?: string;
          document_type?: string;
          folder?: string;
          full_name?: string;
          id?: never;
          id_number_hash?: string;
          id_number_last4?: string;
          request_id?: string;
          review_reason?: string | null;
          review_request_id?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          revoke_reason?: string | null;
          revoke_request_id?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'kyc_submissions_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'kyc_submissions_revoked_by_fkey';
            columns: ['revoked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'kyc_submissions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      leaderboard_prizes: {
        Row: {
          amount: number;
          awarded_at: string;
          board: string;
          board_id: number;
          cancel_reason: string | null;
          cancel_request_id: string | null;
          expires_at: string | null;
          id: number;
          place: number;
          settle_transaction_id: number | null;
          settled_at: string | null;
          status: string;
          transaction_id: number;
          user_id: string;
        };
        Insert: {
          amount: number;
          awarded_at?: string;
          board: string;
          board_id: number;
          cancel_reason?: string | null;
          cancel_request_id?: string | null;
          expires_at?: string | null;
          id?: never;
          place: number;
          settle_transaction_id?: number | null;
          settled_at?: string | null;
          status: string;
          transaction_id: number;
          user_id: string;
        };
        Update: {
          amount?: number;
          awarded_at?: string;
          board?: string;
          board_id?: number;
          cancel_reason?: string | null;
          cancel_request_id?: string | null;
          expires_at?: string | null;
          id?: never;
          place?: number;
          settle_transaction_id?: number | null;
          settled_at?: string | null;
          status?: string;
          transaction_id?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'leaderboard_prizes_settle_transaction_id_fkey';
            columns: ['settle_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'leaderboard_prizes_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'leaderboard_prizes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      ledger_accounts: {
        Row: {
          balance: number;
          code: string;
          created_at: string;
          id: number;
          kind: string;
          non_negative: boolean;
          owner_id: string | null;
        };
        Insert: {
          balance?: number;
          code: string;
          created_at?: string;
          id?: never;
          kind: string;
          non_negative: boolean;
          owner_id?: string | null;
        };
        Update: {
          balance?: number;
          code?: string;
          created_at?: string;
          id?: never;
          kind?: string;
          non_negative?: boolean;
          owner_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'ledger_accounts_owner_id_fkey';
            columns: ['owner_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      ledger_entries: {
        Row: {
          account_id: number;
          amount: number;
          id: number;
          transaction_id: number;
        };
        Insert: {
          account_id: number;
          amount: number;
          id?: never;
          transaction_id: number;
        };
        Update: {
          account_id?: number;
          amount?: number;
          id?: never;
          transaction_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'ledger_entries_account_id_fkey';
            columns: ['account_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_accounts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'ledger_entries_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
        ];
      };
      ledger_transaction_types: {
        Row: {
          category: string;
          description: string;
          key: string;
        };
        Insert: {
          category: string;
          description: string;
          key: string;
        };
        Update: {
          category?: string;
          description?: string;
          key?: string;
        };
        Relationships: [];
      };
      ledger_transactions: {
        Row: {
          corrects_id: number | null;
          created_at: string;
          created_by: string | null;
          fingerprint: string;
          id: number;
          idempotency_key: string;
          reason: string | null;
          reference_id: string | null;
          reference_type: string | null;
          type: string;
        };
        Insert: {
          corrects_id?: number | null;
          created_at?: string;
          created_by?: string | null;
          fingerprint: string;
          id?: never;
          idempotency_key: string;
          reason?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
          type: string;
        };
        Update: {
          corrects_id?: number | null;
          created_at?: string;
          created_by?: string | null;
          fingerprint?: string;
          id?: never;
          idempotency_key?: string;
          reason?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'ledger_transactions_corrects_id_fkey';
            columns: ['corrects_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'ledger_transactions_type_fkey';
            columns: ['type'];
            isOneToOne: false;
            referencedRelation: 'ledger_transaction_types';
            referencedColumns: ['key'];
          },
        ];
      };
      level_changes: {
        Row: {
          capital_average: number;
          created_at: string;
          created_by: string | null;
          from_level: string;
          id: number;
          kind: string;
          reason: string | null;
          request_id: string | null;
          to_level: string;
          user_id: string;
        };
        Insert: {
          capital_average: number;
          created_at?: string;
          created_by?: string | null;
          from_level: string;
          id?: never;
          kind: string;
          reason?: string | null;
          request_id?: string | null;
          to_level: string;
          user_id: string;
        };
        Update: {
          capital_average?: number;
          created_at?: string;
          created_by?: string | null;
          from_level?: string;
          id?: never;
          kind?: string;
          reason?: string | null;
          request_id?: string | null;
          to_level?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'level_changes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      monthly_board_actions: {
        Row: {
          action: string;
          board_id: number;
          created_at: string;
          created_by: string;
          request_id: string;
        };
        Insert: {
          action: string;
          board_id: number;
          created_at?: string;
          created_by: string;
          request_id: string;
        };
        Update: {
          action?: string;
          board_id?: number;
          created_at?: string;
          created_by?: string;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'monthly_board_actions_board_id_fkey';
            columns: ['board_id'];
            isOneToOne: false;
            referencedRelation: 'monthly_boards';
            referencedColumns: ['id'];
          },
        ];
      };
      monthly_board_places: {
        Row: {
          amount: number;
          board_id: number;
          place: number;
        };
        Insert: {
          amount: number;
          board_id: number;
          place: number;
        };
        Update: {
          amount?: number;
          board_id?: number;
          place?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'monthly_board_places_board_id_fkey';
            columns: ['board_id'];
            isOneToOne: false;
            referencedRelation: 'monthly_boards';
            referencedColumns: ['id'];
          },
        ];
      };
      monthly_board_results: {
        Row: {
          board_id: number;
          exclude_reason: string | null;
          excluded_at: string | null;
          reached_at: string;
          score: number;
          user_id: string;
        };
        Insert: {
          board_id: number;
          exclude_reason?: string | null;
          excluded_at?: string | null;
          reached_at: string;
          score: number;
          user_id: string;
        };
        Update: {
          board_id?: number;
          exclude_reason?: string | null;
          excluded_at?: string | null;
          reached_at?: string;
          score?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'monthly_board_results_board_id_fkey';
            columns: ['board_id'];
            isOneToOne: false;
            referencedRelation: 'monthly_boards';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'monthly_board_results_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      monthly_boards: {
        Row: {
          created_at: string;
          created_by: string;
          ended_at: string | null;
          id: number;
          kind: string;
          min_score: number | null;
          month: string;
          paid_at: string | null;
          published_at: string | null;
          repeated_from: number | null;
          repeats_monthly: boolean;
          status: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by: string;
          ended_at?: string | null;
          id?: never;
          kind: string;
          min_score?: number | null;
          month: string;
          paid_at?: string | null;
          published_at?: string | null;
          repeated_from?: number | null;
          repeats_monthly?: boolean;
          status?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          ended_at?: string | null;
          id?: never;
          kind?: string;
          min_score?: number | null;
          month?: string;
          paid_at?: string | null;
          published_at?: string | null;
          repeated_from?: number | null;
          repeats_monthly?: boolean;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'monthly_boards_repeated_from_fkey';
            columns: ['repeated_from'];
            isOneToOne: true;
            referencedRelation: 'monthly_boards';
            referencedColumns: ['id'];
          },
        ];
      };
      notification_events: {
        Row: {
          category: string;
          event: string;
          in_app: boolean;
          in_app_only: boolean;
          locked: boolean;
        };
        Insert: {
          category: string;
          event: string;
          in_app: boolean;
          in_app_only?: boolean;
          locked: boolean;
        };
        Update: {
          category?: string;
          event?: string;
          in_app?: boolean;
          in_app_only?: boolean;
          locked?: boolean;
        };
        Relationships: [];
      };
      notification_outbox: {
        Row: {
          created_at: string;
          dedupe_key: string;
          delivered_at: string | null;
          event: string;
          id: number;
          payload: Json;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          dedupe_key: string;
          delivered_at?: string | null;
          event: string;
          id?: never;
          payload?: Json;
          user_id: string;
        };
        Update: {
          created_at?: string;
          dedupe_key?: string;
          delivered_at?: string | null;
          event?: string;
          id?: never;
          payload?: Json;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notification_outbox_event_known';
            columns: ['event'];
            isOneToOne: false;
            referencedRelation: 'notification_events';
            referencedColumns: ['event'];
          },
        ];
      };
      notification_preferences: {
        Row: {
          category: string;
          channel: string;
          enabled: boolean;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          category: string;
          channel: string;
          enabled: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          category?: string;
          channel?: string;
          enabled?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          category: string;
          created_at: string;
          event: string;
          id: number;
          outbox_id: number;
          payload: Json;
          read_at: string | null;
          user_id: string;
        };
        Insert: {
          category: string;
          created_at?: string;
          event: string;
          id?: never;
          outbox_id: number;
          payload: Json;
          read_at?: string | null;
          user_id: string;
        };
        Update: {
          category?: string;
          created_at?: string;
          event?: string;
          id?: never;
          outbox_id?: number;
          payload?: Json;
          read_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notifications_event_fkey';
            columns: ['event'];
            isOneToOne: false;
            referencedRelation: 'notification_events';
            referencedColumns: ['event'];
          },
          {
            foreignKeyName: 'notifications_outbox_id_fkey';
            columns: ['outbox_id'];
            isOneToOne: true;
            referencedRelation: 'notification_outbox';
            referencedColumns: ['id'];
          },
        ];
      };
      password_failures: {
        Row: {
          email_hash: string;
          failed_at: string;
          id: number;
        };
        Insert: {
          email_hash: string;
          failed_at?: string;
          id?: never;
        };
        Update: {
          email_hash?: string;
          failed_at?: string;
          id?: never;
        };
        Relationships: [];
      };
      permissions: {
        Row: {
          description: string;
          key: string;
        };
        Insert: {
          description: string;
          key: string;
        };
        Update: {
          description?: string;
          key?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_path: string | null;
          created_at: string;
          id: string;
          language: string;
          referral_code: string;
          referral_settled_at: string | null;
          referrer_id: string | null;
          show_in_activity: boolean;
          username: string | null;
          username_changed_at: string | null;
        };
        Insert: {
          avatar_path?: string | null;
          created_at?: string;
          id: string;
          language?: string;
          referral_code: string;
          referral_settled_at?: string | null;
          referrer_id?: string | null;
          show_in_activity?: boolean;
          username?: string | null;
          username_changed_at?: string | null;
        };
        Update: {
          avatar_path?: string | null;
          created_at?: string;
          id?: string;
          language?: string;
          referral_code?: string;
          referral_settled_at?: string | null;
          referrer_id?: string | null;
          show_in_activity?: boolean;
          username?: string | null;
          username_changed_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_referrer_id_fkey';
            columns: ['referrer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'profiles_username_claimed';
            columns: ['username', 'id'];
            isOneToOne: false;
            referencedRelation: 'username_claims';
            referencedColumns: ['username', 'user_id'];
          },
        ];
      };
      rank_changes: {
        Row: {
          created_at: string;
          created_by: string | null;
          direct_active: number;
          from_rank: string;
          id: number;
          kind: string;
          reason: string | null;
          request_id: string | null;
          second_active: number;
          to_rank: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          direct_active: number;
          from_rank: string;
          id?: never;
          kind: string;
          reason?: string | null;
          request_id?: string | null;
          second_active: number;
          to_rank: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          direct_active?: number;
          from_rank?: string;
          id?: never;
          kind?: string;
          reason?: string | null;
          request_id?: string | null;
          second_active?: number;
          to_rank?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'rank_changes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      referral_qualifications: {
        Row: {
          qualified_at: string;
          recorded_at: string;
          referee_id: string;
          referrer_id: string;
          trade_id: number;
        };
        Insert: {
          qualified_at: string;
          recorded_at?: string;
          referee_id: string;
          referrer_id: string;
          trade_id: number;
        };
        Update: {
          qualified_at?: string;
          recorded_at?: string;
          referee_id?: string;
          referrer_id?: string;
          trade_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'referral_qualifications_referee_id_fkey';
            columns: ['referee_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'referral_qualifications_referrer_id_fkey';
            columns: ['referrer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'referral_qualifications_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      referral_share_reversals: {
        Row: {
          amount: number;
          created_at: string;
          created_by: string | null;
          generation: number;
          id: number;
          participation_id: number;
          reason: string;
          referee_id: string;
          referrer_id: string;
          request_id: string;
          shortfall: number;
          trade_id: number;
        };
        Insert: {
          amount: number;
          created_at?: string;
          created_by?: string | null;
          generation: number;
          id?: never;
          participation_id: number;
          reason: string;
          referee_id: string;
          referrer_id: string;
          request_id: string;
          shortfall: number;
          trade_id: number;
        };
        Update: {
          amount?: number;
          created_at?: string;
          created_by?: string | null;
          generation?: number;
          id?: never;
          participation_id?: number;
          reason?: string;
          referee_id?: string;
          referrer_id?: string;
          request_id?: string;
          shortfall?: number;
          trade_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'referral_share_reversals_participation_id_fkey';
            columns: ['participation_id'];
            isOneToOne: false;
            referencedRelation: 'trade_participations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'referral_share_reversals_referee_id_fkey';
            columns: ['referee_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'referral_share_reversals_referrer_id_fkey';
            columns: ['referrer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'referral_share_reversals_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      role_permissions: {
        Row: {
          permission_key: string;
          role_key: string;
        };
        Insert: {
          permission_key: string;
          role_key: string;
        };
        Update: {
          permission_key?: string;
          role_key?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'role_permissions_permission_key_fkey';
            columns: ['permission_key'];
            isOneToOne: false;
            referencedRelation: 'permissions';
            referencedColumns: ['key'];
          },
          {
            foreignKeyName: 'role_permissions_role_key_fkey';
            columns: ['role_key'];
            isOneToOne: false;
            referencedRelation: 'roles';
            referencedColumns: ['key'];
          },
        ];
      };
      roles: {
        Row: {
          description: string;
          is_active: boolean;
          key: string;
        };
        Insert: {
          description: string;
          is_active?: boolean;
          key: string;
        };
        Update: {
          description?: string;
          is_active?: boolean;
          key?: string;
        };
        Relationships: [];
      };
      setting_versions: {
        Row: {
          created_at: string;
          created_by: string | null;
          effective_at: string;
          id: number;
          reason: string;
          request_id: string;
          setting_key: string;
          value: Json;
        };
        Insert: {
          created_at: string;
          created_by?: string | null;
          effective_at: string;
          id?: never;
          reason: string;
          request_id: string;
          setting_key: string;
          value: Json;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          effective_at?: string;
          id?: never;
          reason?: string;
          request_id?: string;
          setting_key?: string;
          value?: Json;
        };
        Relationships: [
          {
            foreignKeyName: 'setting_versions_setting_key_fkey';
            columns: ['setting_key'];
            isOneToOne: false;
            referencedRelation: 'settings';
            referencedColumns: ['key'];
          },
        ];
      };
      settings: {
        Row: {
          allows_unlimited: boolean;
          category: string;
          description: string;
          increase_needs_notice: boolean;
          key: string;
          max_value: number | null;
          min_value: number | null;
          unit: string | null;
          value_type: string;
        };
        Insert: {
          allows_unlimited?: boolean;
          category: string;
          description: string;
          increase_needs_notice?: boolean;
          key: string;
          max_value?: number | null;
          min_value?: number | null;
          unit?: string | null;
          value_type: string;
        };
        Update: {
          allows_unlimited?: boolean;
          category?: string;
          description?: string;
          increase_needs_notice?: boolean;
          key?: string;
          max_value?: number | null;
          min_value?: number | null;
          unit?: string | null;
          value_type?: string;
        };
        Relationships: [];
      };
      site_texts: {
        Row: {
          key: string;
          request_id: string;
          text_ar: string;
          text_en: string;
          updated_at: string;
          updated_by: string;
        };
        Insert: {
          key: string;
          request_id: string;
          text_ar: string;
          text_en: string;
          updated_at?: string;
          updated_by: string;
        };
        Update: {
          key?: string;
          request_id?: string;
          text_ar?: string;
          text_en?: string;
          updated_at?: string;
          updated_by?: string;
        };
        Relationships: [];
      };
      support_attachments: {
        Row: {
          content_type: string;
          created_at: string;
          id: number;
          message_id: number;
          object_path: string;
          size_bytes: number;
        };
        Insert: {
          content_type: string;
          created_at?: string;
          id?: never;
          message_id: number;
          object_path: string;
          size_bytes: number;
        };
        Update: {
          content_type?: string;
          created_at?: string;
          id?: never;
          message_id?: number;
          object_path?: string;
          size_bytes?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'support_attachments_message_id_fkey';
            columns: ['message_id'];
            isOneToOne: false;
            referencedRelation: 'support_messages';
            referencedColumns: ['id'];
          },
        ];
      };
      support_canned_replies: {
        Row: {
          body_ar: string | null;
          body_en: string | null;
          created_at: string;
          id: number;
          title_ar: string | null;
          title_en: string | null;
          updated_at: string;
          updated_by: string;
        };
        Insert: {
          body_ar?: string | null;
          body_en?: string | null;
          created_at?: string;
          id?: never;
          title_ar?: string | null;
          title_en?: string | null;
          updated_at?: string;
          updated_by: string;
        };
        Update: {
          body_ar?: string | null;
          body_en?: string | null;
          created_at?: string;
          id?: never;
          title_ar?: string | null;
          title_en?: string | null;
          updated_at?: string;
          updated_by?: string;
        };
        Relationships: [];
      };
      support_messages: {
        Row: {
          author_id: string;
          body: string;
          created_at: string;
          folder: string | null;
          from_staff: boolean;
          id: number;
          request_id: string;
          ticket_id: number;
        };
        Insert: {
          author_id: string;
          body: string;
          created_at?: string;
          folder?: string | null;
          from_staff: boolean;
          id?: never;
          request_id: string;
          ticket_id: number;
        };
        Update: {
          author_id?: string;
          body?: string;
          created_at?: string;
          folder?: string | null;
          from_staff?: boolean;
          id?: never;
          request_id?: string;
          ticket_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'support_messages_ticket_id_fkey';
            columns: ['ticket_id'];
            isOneToOne: false;
            referencedRelation: 'support_tickets';
            referencedColumns: ['id'];
          },
        ];
      };
      support_tickets: {
        Row: {
          category: string;
          closed_at: string | null;
          closed_by: string | null;
          created_at: string;
          house_position_id: number | null;
          id: number;
          request_id: string;
          status: string;
          subject: string;
          trade_id: number | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          category: string;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          house_position_id?: number | null;
          id?: never;
          request_id: string;
          status?: string;
          subject: string;
          trade_id?: number | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          category?: string;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          house_position_id?: number | null;
          id?: never;
          request_id?: string;
          status?: string;
          subject?: string;
          trade_id?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'support_tickets_house_position_id_fkey';
            columns: ['house_position_id'];
            isOneToOne: false;
            referencedRelation: 'house_positions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'support_tickets_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      trade_actions: {
        Row: {
          action: string;
          created_at: string;
          created_by: string;
          request_id: string;
          trade_id: number;
        };
        Insert: {
          action: string;
          created_at?: string;
          created_by: string;
          request_id: string;
          trade_id: number;
        };
        Update: {
          action?: string;
          created_at?: string;
          created_by?: string;
          request_id?: string;
          trade_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'trade_actions_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      trade_auto_runs: {
        Row: {
          ran_at: string;
          trade_id: number;
        };
        Insert: {
          ran_at?: string;
          trade_id: number;
        };
        Update: {
          ran_at?: string;
          trade_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'trade_auto_runs_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: true;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      trade_code_attempts: {
        Row: {
          attempted_at: string;
          code: string;
          id: number;
          user_id: string;
        };
        Insert: {
          attempted_at?: string;
          code: string;
          id?: never;
          user_id: string;
        };
        Update: {
          attempted_at?: string;
          code?: string;
          id?: never;
          user_id?: string;
        };
        Relationships: [];
      };
      trade_corrections: {
        Row: {
          created_at: string;
          created_by: string;
          id: number;
          reason: string;
          result_percent: number;
          trade_id: number;
          version: number;
        };
        Insert: {
          created_at?: string;
          created_by: string;
          id?: never;
          reason: string;
          result_percent: number;
          trade_id: number;
          version: number;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          id?: never;
          reason?: string;
          result_percent?: number;
          trade_id?: number;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'trade_corrections_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      trade_participations: {
        Row: {
          amount: number;
          counts_in_quota: boolean;
          fee_percent: number;
          id: number;
          join_request_id: string | null;
          join_transaction_id: number;
          joined_at: string;
          level: string;
          quota_week: string;
          refund_transaction_id: number | null;
          source: string;
          status: string;
          trade_id: number;
          user_id: string;
        };
        Insert: {
          amount: number;
          counts_in_quota: boolean;
          fee_percent: number;
          id?: never;
          join_request_id?: string | null;
          join_transaction_id: number;
          joined_at?: string;
          level: string;
          quota_week: string;
          refund_transaction_id?: number | null;
          source: string;
          status?: string;
          trade_id: number;
          user_id: string;
        };
        Update: {
          amount?: number;
          counts_in_quota?: boolean;
          fee_percent?: number;
          id?: never;
          join_request_id?: string | null;
          join_transaction_id?: number;
          joined_at?: string;
          level?: string;
          quota_week?: string;
          refund_transaction_id?: number | null;
          source?: string;
          status?: string;
          trade_id?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trade_participations_join_transaction_id_fkey';
            columns: ['join_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trade_participations_refund_transaction_id_fkey';
            columns: ['refund_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trade_participations_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      trade_proofs: {
        Row: {
          created_at: string;
          created_by: string;
          id: number;
          object_path: string;
          trade_id: number;
        };
        Insert: {
          created_at?: string;
          created_by: string;
          id?: never;
          object_path: string;
          trade_id: number;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          id?: never;
          object_path?: string;
          trade_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'trade_proofs_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      trade_settlement_lines: {
        Row: {
          amount: number;
          created_at: string;
          fee: number;
          fee_percent: number;
          first_amount: number;
          first_percent: number;
          first_shortfall: number;
          first_user: string | null;
          id: number;
          loss: number;
          participation_id: number;
          profit: number;
          result_percent: number;
          second_amount: number;
          second_percent: number;
          second_shortfall: number;
          second_user: string | null;
          trade_id: number;
          user_id: string;
          user_shortfall: number;
          version: number;
        };
        Insert: {
          amount: number;
          created_at?: string;
          fee: number;
          fee_percent: number;
          first_amount: number;
          first_percent: number;
          first_shortfall?: number;
          first_user?: string | null;
          id?: never;
          loss: number;
          participation_id: number;
          profit: number;
          result_percent: number;
          second_amount: number;
          second_percent: number;
          second_shortfall?: number;
          second_user?: string | null;
          trade_id: number;
          user_id: string;
          user_shortfall?: number;
          version: number;
        };
        Update: {
          amount?: number;
          created_at?: string;
          fee?: number;
          fee_percent?: number;
          first_amount?: number;
          first_percent?: number;
          first_shortfall?: number;
          first_user?: string | null;
          id?: never;
          loss?: number;
          participation_id?: number;
          profit?: number;
          result_percent?: number;
          second_amount?: number;
          second_percent?: number;
          second_shortfall?: number;
          second_user?: string | null;
          trade_id?: number;
          user_id?: string;
          user_shortfall?: number;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'trade_settlement_lines_participation_id_fkey';
            columns: ['participation_id'];
            isOneToOne: false;
            referencedRelation: 'trade_participations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trade_settlement_lines_trade_id_fkey';
            columns: ['trade_id'];
            isOneToOne: false;
            referencedRelation: 'trades';
            referencedColumns: ['id'];
          },
        ];
      };
      trades: {
        Row: {
          allow_auto: boolean;
          cancel_reason: string | null;
          cancelled_at: string | null;
          cap: number;
          closed_at: string | null;
          code: string;
          created_at: string;
          created_by: string;
          entry_closes_at: string;
          entry_opens_at: string;
          executed_at: string | null;
          id: number;
          instrument: string;
          max_loss_percent: number;
          max_per_user: number;
          min_level: string | null;
          min_per_user: number;
          note_ar: string | null;
          note_en: string | null;
          over_limit_reason: string | null;
          quota_exempt: boolean;
          result_note_ar: string | null;
          result_note_en: string | null;
          result_percent: number | null;
          status: string;
          stop_loss_level: number;
        };
        Insert: {
          allow_auto: boolean;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cap: number;
          closed_at?: string | null;
          code: string;
          created_at?: string;
          created_by: string;
          entry_closes_at: string;
          entry_opens_at: string;
          executed_at?: string | null;
          id?: never;
          instrument: string;
          max_loss_percent: number;
          max_per_user: number;
          min_level?: string | null;
          min_per_user: number;
          note_ar?: string | null;
          note_en?: string | null;
          over_limit_reason?: string | null;
          quota_exempt?: boolean;
          result_note_ar?: string | null;
          result_note_en?: string | null;
          result_percent?: number | null;
          status?: string;
          stop_loss_level: number;
        };
        Update: {
          allow_auto?: boolean;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cap?: number;
          closed_at?: string | null;
          code?: string;
          created_at?: string;
          created_by?: string;
          entry_closes_at?: string;
          entry_opens_at?: string;
          executed_at?: string | null;
          id?: never;
          instrument?: string;
          max_loss_percent?: number;
          max_per_user?: number;
          min_level?: string | null;
          min_per_user?: number;
          note_ar?: string | null;
          note_en?: string | null;
          over_limit_reason?: string | null;
          quota_exempt?: boolean;
          result_note_ar?: string | null;
          result_note_en?: string | null;
          result_percent?: number | null;
          status?: string;
          stop_loss_level?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'trades_instrument_fkey';
            columns: ['instrument'];
            isOneToOne: false;
            referencedRelation: 'instruments';
            referencedColumns: ['key'];
          },
        ];
      };
      user_levels: {
        Row: {
          below_since: string | null;
          changed_at: string;
          level: string;
          notice_sent_at: string | null;
          pinned_level: string | null;
          pinned_until: string | null;
          user_id: string;
        };
        Insert: {
          below_since?: string | null;
          changed_at: string;
          level: string;
          notice_sent_at?: string | null;
          pinned_level?: string | null;
          pinned_until?: string | null;
          user_id: string;
        };
        Update: {
          below_since?: string | null;
          changed_at?: string;
          level?: string;
          notice_sent_at?: string | null;
          pinned_level?: string | null;
          pinned_until?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_levels_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      user_ranks: {
        Row: {
          below_since: string | null;
          changed_at: string;
          notice_sent_at: string | null;
          pinned_rank: string | null;
          pinned_until: string | null;
          rewards_suspended: boolean;
          team_rank: string;
          user_id: string;
        };
        Insert: {
          below_since?: string | null;
          changed_at: string;
          notice_sent_at?: string | null;
          pinned_rank?: string | null;
          pinned_until?: string | null;
          rewards_suspended?: boolean;
          team_rank: string;
          user_id: string;
        };
        Update: {
          below_since?: string | null;
          changed_at?: string;
          notice_sent_at?: string | null;
          pinned_rank?: string | null;
          pinned_until?: string | null;
          rewards_suspended?: boolean;
          team_rank?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_ranks_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      user_roles: {
        Row: {
          granted_at: string;
          role_key: string;
          user_id: string;
        };
        Insert: {
          granted_at?: string;
          role_key: string;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          role_key?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_roles_role_key_fkey';
            columns: ['role_key'];
            isOneToOne: false;
            referencedRelation: 'roles';
            referencedColumns: ['key'];
          },
        ];
      };
      user_suspensions: {
        Row: {
          created_at: string;
          created_by: string;
          ends_at: string | null;
          id: number;
          lift_reason: string | null;
          lift_request_id: string | null;
          lifted_at: string | null;
          lifted_by: string | null;
          reason: string;
          request_id: string;
          scope: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          created_by: string;
          ends_at?: string | null;
          id?: never;
          lift_reason?: string | null;
          lift_request_id?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason: string;
          request_id: string;
          scope?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          ends_at?: string | null;
          id?: never;
          lift_reason?: string | null;
          lift_request_id?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason?: string;
          request_id?: string;
          scope?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_suspensions_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_suspensions_lifted_by_fkey';
            columns: ['lifted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_suspensions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      username_changes: {
        Row: {
          changed_at: string;
          id: number;
          new_username: string;
          old_username: string | null;
          request_id: string;
          user_id: string;
        };
        Insert: {
          changed_at?: string;
          id?: never;
          new_username: string;
          old_username?: string | null;
          request_id: string;
          user_id: string;
        };
        Update: {
          changed_at?: string;
          id?: never;
          new_username?: string;
          old_username?: string | null;
          request_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'username_changes_new_username_user_id_fkey';
            columns: ['new_username', 'user_id'];
            isOneToOne: false;
            referencedRelation: 'username_claims';
            referencedColumns: ['username', 'user_id'];
          },
          {
            foreignKeyName: 'username_changes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      username_claims: {
        Row: {
          claimed_at: string;
          user_id: string;
          username: string;
        };
        Insert: {
          claimed_at?: string;
          user_id: string;
          username: string;
        };
        Update: {
          claimed_at?: string;
          user_id?: string;
          username?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'username_claims_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      withdrawal_actions: {
        Row: {
          action: string;
          actor: string | null;
          batch_id: number | null;
          created_at: string;
          id: number;
          reason: string | null;
          request_id: string | null;
          tx_hash: string | null;
          withdrawal_id: number;
        };
        Insert: {
          action: string;
          actor?: string | null;
          batch_id?: number | null;
          created_at?: string;
          id?: never;
          reason?: string | null;
          request_id?: string | null;
          tx_hash?: string | null;
          withdrawal_id: number;
        };
        Update: {
          action?: string;
          actor?: string | null;
          batch_id?: number | null;
          created_at?: string;
          id?: never;
          reason?: string | null;
          request_id?: string | null;
          tx_hash?: string | null;
          withdrawal_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'withdrawal_actions_batch_id_fkey';
            columns: ['batch_id'];
            isOneToOne: false;
            referencedRelation: 'withdrawal_batches';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawal_actions_withdrawal_id_fkey';
            columns: ['withdrawal_id'];
            isOneToOne: false;
            referencedRelation: 'withdrawals';
            referencedColumns: ['id'];
          },
        ];
      };
      withdrawal_addresses: {
        Row: {
          address: string;
          created_at: string;
          email_confirmed_at: string | null;
          frozen_until: string | null;
          id: number;
          is_change: boolean;
          request_id: string;
          review_reason: string | null;
          review_request_id: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          user_id: string;
        };
        Insert: {
          address: string;
          created_at?: string;
          email_confirmed_at?: string | null;
          frozen_until?: string | null;
          id?: never;
          is_change: boolean;
          request_id: string;
          review_reason?: string | null;
          review_request_id?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          address?: string;
          created_at?: string;
          email_confirmed_at?: string | null;
          frozen_until?: string | null;
          id?: never;
          is_change?: boolean;
          request_id?: string;
          review_reason?: string | null;
          review_request_id?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'withdrawal_addresses_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      withdrawal_batches: {
        Row: {
          created_at: string;
          created_by: string;
          csv: string;
          fingerprint: string;
          id: number;
          items: number;
          request_id: string;
          total: number;
        };
        Insert: {
          created_at?: string;
          created_by: string;
          csv: string;
          fingerprint: string;
          id?: never;
          items: number;
          request_id: string;
          total: number;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          csv?: string;
          fingerprint?: string;
          id?: never;
          items?: number;
          request_id?: string;
          total?: number;
        };
        Relationships: [];
      };
      withdrawal_holds: {
        Row: {
          action_id: number;
          created_at: string;
          id: number;
          until: string;
          user_id: string;
        };
        Insert: {
          action_id: number;
          created_at?: string;
          id?: never;
          until: string;
          user_id: string;
        };
        Update: {
          action_id?: number;
          created_at?: string;
          id?: never;
          until?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'withdrawal_holds_action_id_fkey';
            columns: ['action_id'];
            isOneToOne: true;
            referencedRelation: 'admin_account_actions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawal_holds_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      withdrawal_senders: {
        Row: {
          address: string;
          created_at: string;
          created_by: string | null;
          label: string;
        };
        Insert: {
          address: string;
          created_at?: string;
          created_by?: string | null;
          label: string;
        };
        Update: {
          address?: string;
          created_at?: string;
          created_by?: string | null;
          label?: string;
        };
        Relationships: [];
      };
      withdrawal_user_controls: {
        Row: {
          address_locked: boolean;
          daily_amount_limit: number | null;
          daily_count_limit: number | null;
          paused: boolean;
          reason: string;
          updated_at: string;
          updated_by: string | null;
          user_id: string;
        };
        Insert: {
          address_locked?: boolean;
          daily_amount_limit?: number | null;
          daily_count_limit?: number | null;
          paused?: boolean;
          reason: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id: string;
        };
        Update: {
          address_locked?: boolean;
          daily_amount_limit?: number | null;
          daily_count_limit?: number | null;
          paused?: boolean;
          reason?: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'withdrawal_user_controls_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      withdrawals: {
        Row: {
          address: string;
          address_id: number;
          amount: number;
          approved_at: string | null;
          approved_by: string | null;
          batch_id: number | null;
          broadcast_at: string | null;
          created_at: string;
          email_confirmed_at: string | null;
          end_reason: string | null;
          fee: number;
          fee_percent: number;
          fee_transaction_id: number | null;
          finished_at: string | null;
          hold_transaction_id: number;
          id: number;
          net: number;
          problem: string | null;
          problem_at: string | null;
          problem_detail: string | null;
          release_transaction_id: number | null;
          request_id: string;
          sent_block: number | null;
          sent_transaction_id: number | null;
          status: string;
          tx_hash: string | null;
          user_id: string;
        };
        Insert: {
          address: string;
          address_id: number;
          amount: number;
          approved_at?: string | null;
          approved_by?: string | null;
          batch_id?: number | null;
          broadcast_at?: string | null;
          created_at?: string;
          email_confirmed_at?: string | null;
          end_reason?: string | null;
          fee: number;
          fee_percent: number;
          fee_transaction_id?: number | null;
          finished_at?: string | null;
          hold_transaction_id: number;
          id?: never;
          net: number;
          problem?: string | null;
          problem_at?: string | null;
          problem_detail?: string | null;
          release_transaction_id?: number | null;
          request_id: string;
          sent_block?: number | null;
          sent_transaction_id?: number | null;
          status?: string;
          tx_hash?: string | null;
          user_id: string;
        };
        Update: {
          address?: string;
          address_id?: number;
          amount?: number;
          approved_at?: string | null;
          approved_by?: string | null;
          batch_id?: number | null;
          broadcast_at?: string | null;
          created_at?: string;
          email_confirmed_at?: string | null;
          end_reason?: string | null;
          fee?: number;
          fee_percent?: number;
          fee_transaction_id?: number | null;
          finished_at?: string | null;
          hold_transaction_id?: number;
          id?: never;
          net?: number;
          problem?: string | null;
          problem_at?: string | null;
          problem_detail?: string | null;
          release_transaction_id?: number | null;
          request_id?: string;
          sent_block?: number | null;
          sent_transaction_id?: number | null;
          status?: string;
          tx_hash?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'withdrawals_address_id_fkey';
            columns: ['address_id'];
            isOneToOne: false;
            referencedRelation: 'withdrawal_addresses';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawals_batch_id_fkey';
            columns: ['batch_id'];
            isOneToOne: false;
            referencedRelation: 'withdrawal_batches';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawals_fee_transaction_id_fkey';
            columns: ['fee_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawals_hold_transaction_id_fkey';
            columns: ['hold_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawals_release_transaction_id_fkey';
            columns: ['release_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawals_sent_transaction_id_fkey';
            columns: ['sent_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'withdrawals_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      accept_casino_disclosure: { Args: { p_version: number }; Returns: string };
      accept_house_disclosure: { Args: { p_version: number }; Returns: string };
      add_withdrawal_sender: {
        Args: { p_address: string; p_label: string };
        Returns: undefined;
      };
      admin_academy_action: {
        Args: {
          p_action: string;
          p_id: number;
          p_kind: string;
          p_publish_at: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_academy_quiz: { Args: { p_quiz_id: number }; Returns: Json };
      admin_academy_quiz_action: {
        Args: {
          p_action: string;
          p_id: number;
          p_kind: string;
          p_publish_at: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_academy_tree: { Args: never; Returns: Json };
      admin_account_closure: { Args: { p_user: string }; Returns: Json };
      admin_account_standing: { Args: { p_user: string }; Returns: Json };
      admin_add_casino_wheel_table: {
        Args: { p_reason: string; p_request_id: string; p_segments: string[] };
        Returns: number;
      };
      admin_add_house_maintenance: {
        Args: {
          p_ends_at: string;
          p_reason: string;
          p_request_id: string;
          p_starts_at: string;
        };
        Returns: number;
      };
      admin_adjust_balance: {
        Args: {
          p_amount: string;
          p_counter: string;
          p_direction: string;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      admin_broadcast: {
        Args: {
          p_body_ar: string;
          p_body_en: string;
          p_request_id: string;
          p_title_ar: string;
          p_title_en: string;
        };
        Returns: number;
      };
      admin_cancel_challenge_prize: {
        Args: { p_prize_id: number; p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_cancel_house_maintenance: {
        Args: { p_id: number; p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_cancel_leaderboard_prize: {
        Args: { p_prize_id: number; p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_change_email: {
        Args: {
          p_email: string;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      admin_change_username: {
        Args: {
          p_reason: string;
          p_request_id: string;
          p_user: string;
          p_username: string;
        };
        Returns: number;
      };
      admin_close_account: {
        Args: {
          p_reason: string;
          p_request_id: string;
          p_ticket_id: number;
          p_user: string;
        };
        Returns: string;
      };
      admin_close_support_ticket: {
        Args: { p_ticket_id: number };
        Returns: undefined;
      };
      admin_competition_standings: {
        Args: { p_id: number };
        Returns: {
          entry_id: number;
          exclude_reason: string;
          excluded: boolean;
          final_balance: string;
          identity_approved: boolean;
          paid_expires_at: string;
          paid_prize: string;
          paid_prize_id: number;
          paid_status: string;
          place: number;
          prize: string;
          qualified: boolean;
          return_percent: string;
          shared_device: boolean;
          trades: number;
          username: string;
        }[];
      };
      admin_correct_casino_round: {
        Args: {
          p_evidence: string;
          p_reason: string;
          p_request_id: string;
          p_round: number;
          p_true_payout: string;
        };
        Returns: number;
      };
      admin_correct_house_close: {
        Args: {
          p_close: number;
          p_evidence: string;
          p_market_entry: string;
          p_market_exit: string;
          p_reason: string;
          p_request_id: string;
        };
        Returns: number;
      };
      admin_delete_support_reply: { Args: { p_id: number }; Returns: undefined };
      admin_demo_instruments: {
        Args: never;
        Returns: {
          enabled: boolean;
          max_leverage: number;
          max_margin: string;
          min_margin: string;
          open_positions: number;
          spread_percent: string;
          symbol: string;
          updated_at: string;
        }[];
      };
      admin_export_contacts: { Args: never; Returns: Json };
      admin_export_subscribers: {
        Args: {
          p_has_balance?: boolean;
          p_kyc?: string;
          p_query?: string;
          p_sort?: string;
          p_state?: string;
        };
        Returns: {
          available: string;
          casino: string;
          created_at: string;
          email: string;
          full_name: string;
          in_positions: string;
          in_trades: string;
          kyc_status: string;
          language: string;
          last_sign_in_at: string;
          pending_rewards: string;
          pending_withdrawal: string;
          state: string;
          username: string;
        }[];
      };
      admin_fund_casino_reserve: {
        Args: { p_amount: string; p_reason: string; p_request_id: string };
        Returns: number;
      };
      admin_fund_house_reserve: {
        Args: { p_amount: string; p_reason: string; p_request_id: string };
        Returns: number;
      };
      admin_get_casino_actions: {
        Args: { p_before?: number; p_limit: number };
        Returns: {
          action: string;
          actor_username: string;
          created_at: string;
          detail: Json;
          game: string;
          id: number;
          reason: string;
        }[];
      };
      admin_get_casino_corrections: {
        Args: { p_before?: number; p_limit: number };
        Returns: {
          actor_username: string;
          created_at: string;
          difference: string;
          evidence: string;
          game: string;
          id: number;
          moved: string;
          old_payout: string;
          reason: string;
          round_id: number;
          shortfall: string;
          true_payout: string;
          username: string;
        }[];
      };
      admin_get_casino_daily_checks: {
        Args: { p_limit: number };
        Returns: {
          created_at: string;
          day: string;
          expected_rtp: string;
          games: Json;
          problems: string[];
          reserve_end: string;
          reserve_start: string;
        }[];
      };
      admin_get_casino_demo_stats: {
        Args: never;
        Returns: {
          bet_total: string;
          game: string;
          house_net: string;
          paid_total: string;
          period: string;
          players: number;
          rounds: number;
          rtp_percent: string;
        }[];
      };
      admin_get_casino_flags: {
        Args: { p_limit: number; p_open_only: boolean };
        Returns: {
          created_at: string;
          decision: string;
          detail: Json;
          id: number;
          kind: string;
          review_reason: string;
          reviewed_at: string;
          reviewer_username: string;
          subject: string;
          user_id: string;
          username: string;
        }[];
      };
      admin_get_casino_games: {
        Args: never;
        Returns: {
          enabled: boolean;
          key: string;
          updated_at: string;
        }[];
      };
      admin_get_casino_real_overview: {
        Args: never;
        Returns: {
          casino_balances: string;
          corrections_shortfall: string;
          drop_today_percent: string;
          funded_total: string;
          max_payout: string;
          missing: string[];
          paused_at: string;
          players_today: number;
          real_on: boolean;
          reserve: string;
          resumed_at: string;
          withdrawn_total: string;
        }[];
      };
      admin_get_casino_real_stats: {
        Args: never;
        Returns: {
          bet_total: string;
          game: string;
          house_net: string;
          paid_total: string;
          period: string;
          players: number;
          rounds: number;
          rtp_percent: string;
        }[];
      };
      admin_get_casino_round: {
        Args: { p_round: number };
        Returns: {
          bet: string;
          client_seed: string;
          correctable_until: string;
          correction_id: number;
          created_at: string;
          game: string;
          id: number;
          multiplier: string;
          nonce: number;
          payout: string;
          result: number;
          rise_stop: string;
          rise_target: string;
          roll_over: boolean;
          seed_id: number;
          server_seed: string;
          server_seed_hash: string;
          threshold: number;
          true_payout: string;
          user_id: string;
          username: string;
          wheel_segment: number;
          wheel_table_id: number;
          win_chance: string;
          won: boolean;
        }[];
      };
      admin_get_casino_state: {
        Args: never;
        Returns: {
          global_kill_on: boolean;
          kill_on: boolean;
          missing_demo: string[];
          missing_real: string[];
        }[];
      };
      admin_get_casino_top_wins: {
        Args: { p_limit: number };
        Returns: {
          bet: string;
          created_at: string;
          game: string;
          net: string;
          payout: string;
          round_id: number;
          username: string;
        }[];
      };
      admin_get_casino_wheel_tables: {
        Args: never;
        Returns: {
          active: boolean;
          created_at: string;
          id: number;
          segments: string[];
          usable: boolean;
          win_chance: string;
        }[];
      };
      admin_get_house_position: { Args: { p_position: number }; Returns: Json };
      admin_get_member_standing: {
        Args: { p_user: string };
        Returns: {
          capital_average: string;
          direct_active: number;
          joining_reward_id: number;
          joining_reward_status: string;
          joining_rewards_earned: number;
          level: string;
          level_below_since: string;
          level_notice_sent_at: string;
          level_pinned: string;
          level_pinned_until: string;
          rank_below_since: string;
          rank_notice_sent_at: string;
          rank_pinned: string;
          rank_pinned_until: string;
          rewards_suspended: boolean;
          second_active: number;
          second_referrer: string;
          stored_level: string;
          stored_rank: string;
          team_rank: string;
        }[];
      };
      admin_get_support_ticket: { Args: { p_ticket_id: number }; Returns: Json };
      admin_house_overview: { Args: never; Returns: Json };
      admin_house_setup: { Args: never; Returns: Json };
      admin_lesson_task: { Args: { p_lesson_id: number }; Returns: Json };
      admin_list_audit: {
        Args: { p_action?: string; p_before?: number };
        Returns: {
          action: string;
          actor_email: string;
          after: Json;
          before: Json;
          id: number;
          occurred_at: string;
          reason: string;
          target_id: string;
          target_type: string;
        }[];
      };
      admin_list_balance_adjustments: {
        Args: { p_user: string };
        Returns: {
          actor_email: string;
          amount: string;
          counter: string;
          created_at: string;
          direction: string;
          reason: string;
          transaction_id: number;
        }[];
      };
      admin_list_challenge_prizes: {
        Args: { p_challenge_id: number };
        Returns: {
          amount: string;
          awarded_at: string;
          expires_at: string;
          id: number;
          status: string;
          username: string;
        }[];
      };
      admin_list_challenges: {
        Args: { p_id?: number };
        Returns: {
          challenge: Json;
        }[];
      };
      admin_list_competitions: {
        Args: { p_id?: number };
        Returns: {
          created_at: string;
          description_ar: string;
          description_en: string;
          ended_at: string;
          ends_at: string;
          entries: number;
          id: number;
          join_until: string;
          min_trades: number;
          paid_at: string;
          places: string[];
          prize_total: string;
          repeated_from: number;
          repeats_monthly: boolean;
          start_balance: string;
          starts_at: string;
          status: string;
          title_ar: string;
          title_en: string;
        }[];
      };
      admin_list_held_deposits: {
        Args: never;
        Returns: {
          address: string;
          amount: string;
          created_at: string;
          currency: string;
          hold_reason: string;
          id: number;
          reported_amount: string;
          tx_hash: string;
          user_email: string;
          user_id: string;
          username: string;
        }[];
      };
      admin_list_house_actions: {
        Args: { p_limit?: number };
        Returns: {
          action: string;
          actor: string;
          created_at: string;
          detail: Json;
          id: number;
          reason: string;
          symbol: string;
        }[];
      };
      admin_list_house_positions: {
        Args: { p_limit?: number; p_open?: boolean };
        Returns: {
          close_reason: string;
          closed_at: string;
          entry_price: string;
          id: number;
          initial_margin: string;
          leverage: number;
          margin: string;
          opened_at: string;
          result: string;
          side: string;
          status: string;
          stop_loss: string;
          stop_out_price: string;
          symbol: string;
          take_profit: string;
          user_id: string;
          username: string;
        }[];
      };
      admin_list_joining_rewards: {
        Args: { p_status?: string };
        Returns: {
          amount: string;
          created_at: string;
          flags: string[];
          id: number;
          referee_email: string;
          referee_id: string;
          referrer_email: string;
          referrer_id: string;
          release_at: string;
          review_decision: string;
          review_reason: string;
          reviewed_at: string;
          settled_at: string;
          status: string;
          trade_id: number;
          unpaid_reason: string;
        }[];
      };
      admin_list_kyc: {
        Args: { p_status?: string };
        Returns: {
          birth_date: string;
          country: string;
          created_at: string;
          document_type: string;
          documents: Json;
          earlier_submissions: number;
          email: string;
          full_name: string;
          id: number;
          id_number_last4: string;
          review_reason: string;
          reviewed_at: string;
          revoke_reason: string;
          revoked_at: string;
          same_number_users: number;
          status: string;
          user_id: string;
        }[];
      };
      admin_list_member_changes: {
        Args: { p_user: string };
        Returns: {
          created_at: string;
          created_by: string;
          from_value: string;
          kind: string;
          reason: string;
          scope: string;
          to_value: string;
        }[];
      };
      admin_list_messages: { Args: { p_user?: string }; Returns: Json };
      admin_list_monthly_boards: {
        Args: { p_id?: number };
        Returns: {
          created_at: string;
          ended_at: string;
          id: number;
          kind: string;
          min_score: number;
          month: string;
          paid_at: string;
          places: string[];
          prize_total: string;
          repeated_from: number;
          repeats_monthly: boolean;
          results: number;
          status: string;
        }[];
      };
      admin_list_subscribers: {
        Args: {
          p_has_balance?: boolean;
          p_kyc?: string;
          p_page?: number;
          p_query?: string;
          p_sort?: string;
          p_state?: string;
        };
        Returns: {
          available: string;
          avatar_path: string;
          created_at: string;
          email: string;
          full_name: string;
          kyc_status: string;
          last_sign_in_at: string;
          matches: number;
          state: string;
          total: string;
          user_id: string;
          username: string;
        }[];
      };
      admin_list_support_replies: {
        Args: never;
        Returns: {
          body_ar: string;
          body_en: string;
          id: number;
          title_ar: string;
          title_en: string;
          updated_at: string;
        }[];
      };
      admin_list_support_tickets: {
        Args: { p_status?: string };
        Returns: {
          category: string;
          created_at: string;
          email: string;
          files: number;
          id: number;
          messages: number;
          overdue: boolean;
          status: string;
          subject: string;
          trade_id: number;
          updated_at: string;
          user_id: string;
          username: string;
        }[];
      };
      admin_list_trades: {
        Args: { p_trade_id?: number };
        Returns: {
          allow_auto: boolean;
          cancel_reason: string;
          cancelled_at: string;
          cap: string;
          closed_at: string;
          code: string;
          corrections: number;
          created_at: string;
          entry_closes_at: string;
          entry_opens_at: string;
          executed_at: string;
          id: number;
          instrument: string;
          joined: string;
          max_loss_percent: string;
          max_per_user: string;
          min_level: string;
          min_per_user: string;
          note_ar: string;
          note_en: string;
          over_limit_reason: string;
          participants: number;
          phase: string;
          proofs: number;
          quota_exempt: boolean;
          result_note_ar: string;
          result_note_en: string;
          result_percent: string;
          stop_loss_level: string;
        }[];
      };
      admin_list_withdrawal_addresses: {
        Args: never;
        Returns: {
          address: string;
          created_at: string;
          current_address: string;
          email: string;
          email_confirmed_at: string;
          id: number;
          is_change: boolean;
          user_id: string;
        }[];
      };
      admin_list_withdrawal_batches: {
        Args: never;
        Returns: {
          broadcast: number;
          created_at: string;
          fingerprint: string;
          id: number;
          items: number;
          sent: number;
          total: string;
          waiting: number;
        }[];
      };
      admin_list_withdrawals: {
        Args: { p_status?: string };
        Returns: {
          address: string;
          address_set_by_admin: boolean;
          address_since: string;
          amount: string;
          approved_at: string;
          batch_id: number;
          broadcast_at: string;
          created_at: string;
          email: string;
          email_confirmed_at: string;
          end_reason: string;
          fee: string;
          finished_at: string;
          id: number;
          kyc_status: string;
          net: string;
          priority: boolean;
          problem: string;
          problem_detail: string;
          sent_before: number;
          status: string;
          tx_hash: string;
          user_frozen: boolean;
          user_id: string;
          user_level: string;
          user_paused: boolean;
        }[];
      };
      admin_marketing_budget: {
        Args: never;
        Returns: {
          free: string;
          month_start: string;
          monthly: string;
          reserved: string;
          spent: string;
        }[];
      };
      admin_message_subscriber: {
        Args: {
          p_body_ar: string;
          p_body_en: string;
          p_request_id: string;
          p_title_ar: string;
          p_title_en: string;
          p_user: string;
        };
        Returns: number;
      };
      admin_monthly_board_standings: {
        Args: { p_id: number };
        Returns: {
          exclude_reason: string;
          excluded: boolean;
          identity_approved: boolean;
          paid_expires_at: string;
          paid_prize: string;
          paid_prize_id: number;
          paid_status: string;
          place: number;
          prize: string;
          qualified: boolean;
          reached_at: string;
          score: number;
          shared_device: boolean;
          user_id: string;
          username: string;
        }[];
      };
      admin_open_kyc_document: {
        Args: { p_document_id: number };
        Returns: string;
      };
      admin_open_subscriber: { Args: { p_user: string }; Returns: Json };
      admin_pay_competition: {
        Args: { p_id: number; p_request_id: string };
        Returns: number;
      };
      admin_pay_monthly_board: {
        Args: { p_id: number; p_request_id: string };
        Returns: number;
      };
      admin_publish_casino_disclosure: {
        Args: {
          p_body_ar: string;
          p_body_en: string;
          p_reason: string;
          p_request_id: string;
        };
        Returns: number;
      };
      admin_publish_house_disclosure: {
        Args: {
          p_body_ar: string;
          p_body_en: string;
          p_reason: string;
          p_request_id: string;
        };
        Returns: number;
      };
      admin_remove_avatar: {
        Args: { p_reason: string; p_request_id: string; p_user: string };
        Returns: string;
      };
      admin_reopen_account: {
        Args: {
          p_email: string;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      admin_reply_support_ticket: {
        Args: {
          p_body: string;
          p_close: boolean;
          p_folder: string;
          p_request_id: string;
          p_ticket_id: number;
        };
        Returns: number;
      };
      admin_reset_two_factor: {
        Args: {
          p_passkeys: boolean;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      admin_resume_casino_real: {
        Args: { p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_review_casino_flag: {
        Args: {
          p_decision: string;
          p_flag: number;
          p_reason: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_revoke_withdrawal_address: {
        Args: {
          p_reason: string;
          p_request_id: string;
          p_ticket_id: number;
          p_user: string;
        };
        Returns: number;
      };
      admin_save_academy_item: {
        Args: {
          p_id: number;
          p_item: Json;
          p_kind: string;
          p_parent_id: number;
          p_request_id: string;
        };
        Returns: number;
      };
      admin_save_academy_question: {
        Args: {
          p_id: number;
          p_item: Json;
          p_quiz_id: number;
          p_request_id: string;
        };
        Returns: number;
      };
      admin_save_academy_quiz: {
        Args: {
          p_course_id: number;
          p_id: number;
          p_question_count: number;
          p_request_id: string;
          p_unit_id: number;
        };
        Returns: number;
      };
      admin_save_challenge: {
        Args: { p_challenge: Json; p_id: number; p_request_id: string };
        Returns: number;
      };
      admin_save_competition: {
        Args: { p_competition: Json; p_id: number; p_request_id: string };
        Returns: number;
      };
      admin_save_monthly_board: {
        Args: { p_board: Json; p_id: number; p_request_id: string };
        Returns: number;
      };
      admin_save_support_reply: {
        Args: {
          p_body_ar: string;
          p_body_en: string;
          p_id: number;
          p_title_ar: string;
          p_title_en: string;
        };
        Returns: number;
      };
      admin_search_subscribers: {
        Args: { p_query?: string };
        Returns: {
          avatar_path: string;
          created_at: string;
          email: string;
          full_name: string;
          kyc_status: string;
          referral_code: string;
          suspended: boolean;
          user_id: string;
          username: string;
        }[];
      };
      admin_set_casino_game: {
        Args: {
          p_game: string;
          p_on: boolean;
          p_reason: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_set_casino_kill: {
        Args: { p_on: boolean; p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_set_casino_real: {
        Args: { p_on: boolean; p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_set_casino_wheel_table: {
        Args: {
          p_on: boolean;
          p_reason: string;
          p_request_id: string;
          p_table: number;
        };
        Returns: undefined;
      };
      admin_set_challenge_status: {
        Args: {
          p_action: string;
          p_id: number;
          p_reason: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_set_competition_entry: {
        Args: {
          p_entry: number;
          p_excluded: boolean;
          p_reason: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_set_competition_status: {
        Args: {
          p_action: string;
          p_id: number;
          p_reason: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_set_demo_instrument: {
        Args: {
          p_enabled: boolean;
          p_max_leverage: string;
          p_max_margin: string;
          p_min_margin: string;
          p_request_id: string;
          p_spread_percent: string;
          p_symbol: string;
        };
        Returns: undefined;
      };
      admin_set_house_config: {
        Args: {
          p_appropriateness_quiz: number;
          p_reason: string;
          p_request_id: string;
          p_second_source: string;
        };
        Returns: undefined;
      };
      admin_set_house_instrument: {
        Args: {
          p_enabled: boolean;
          p_exposure_cap: string;
          p_max_leverage: string;
          p_max_margin: string;
          p_min_margin: string;
          p_reason: string;
          p_request_id: string;
          p_spread_percent: string;
          p_symbol: string;
        };
        Returns: undefined;
      };
      admin_set_house_kill: {
        Args: { p_on: boolean; p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_set_house_master: {
        Args: { p_on: boolean; p_reason: string; p_request_id: string };
        Returns: undefined;
      };
      admin_set_house_reduce_only: {
        Args: {
          p_on: boolean;
          p_reason: string;
          p_request_id: string;
          p_symbol: string;
        };
        Returns: undefined;
      };
      admin_set_lesson_task: {
        Args: {
          p_lesson_id: number;
          p_request_id: string;
          p_template: string;
          p_value: string;
        };
        Returns: undefined;
      };
      admin_set_marketing_budget: {
        Args: { p_amount: string; p_request_id: string };
        Returns: undefined;
      };
      admin_set_monthly_board_entry: {
        Args: {
          p_excluded: boolean;
          p_id: number;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: undefined;
      };
      admin_set_monthly_board_status: {
        Args: {
          p_action: string;
          p_id: number;
          p_reason: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      admin_set_site_text: {
        Args: {
          p_key: string;
          p_request_id: string;
          p_text_ar: string;
          p_text_en: string;
        };
        Returns: undefined;
      };
      admin_set_withdrawal_address: {
        Args: {
          p_address: string;
          p_reason: string;
          p_request_id: string;
          p_ticket_id: number;
          p_user: string;
        };
        Returns: number;
      };
      admin_sign_out_everywhere: {
        Args: { p_reason: string; p_request_id: string; p_user: string };
        Returns: number;
      };
      admin_site_texts: {
        Args: never;
        Returns: {
          key: string;
          text_ar: string;
          text_en: string;
          updated_at: string;
        }[];
      };
      admin_subscriber_activity: { Args: { p_user: string }; Returns: Json };
      admin_subscriber_audit: {
        Args: { p_before?: number; p_user: string };
        Returns: {
          action: string;
          actor_email: string;
          after: Json;
          before: Json;
          id: number;
          occurred_at: string;
          reason: string;
          target_id: string;
          target_type: string;
        }[];
      };
      admin_subscriber_devices: { Args: { p_user: string }; Returns: Json };
      admin_support_counts: {
        Args: never;
        Returns: {
          closed: number;
          overdue: number;
          waiting_us: number;
          waiting_you: number;
        }[];
      };
      admin_take_house_surplus: {
        Args: { p_amount: string; p_reason: string; p_request_id: string };
        Returns: number;
      };
      admin_trade_corrections: {
        Args: { p_trade_id: number };
        Returns: {
          created_at: string;
          reason: string;
          result_percent: string;
          version: number;
        }[];
      };
      admin_trade_proofs: {
        Args: { p_trade_id: number };
        Returns: {
          created_at: string;
          object_path: string;
        }[];
      };
      admin_trade_result: {
        Args: { p_trade_id: number };
        Returns: {
          amount: string;
          email: string;
          fee: string;
          first_share: string;
          loss: string;
          net: string;
          participation_id: number;
          profit: string;
          returned: string;
          second_share: string;
          shortfall: string;
        }[];
      };
      admin_unlink_sign_in: {
        Args: {
          p_method: string;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      admin_withdraw_casino_reserve: {
        Args: { p_amount: string; p_reason: string; p_request_id: string };
        Returns: number;
      };
      admin_withdrawal_address: { Args: { p_user: string }; Returns: Json };
      admin_withdrawal_batch_csv: {
        Args: { p_batch_id: number };
        Returns: string;
      };
      admin_withdrawal_controls: { Args: never; Returns: Json };
      attach_trade_proof: {
        Args: {
          p_object_path: string;
          p_request_id: string;
          p_trade_id: number;
        };
        Returns: undefined;
      };
      authorize_web3_change: { Args: never; Returns: string };
      avatar_admin_can_remove: { Args: { p_name: string }; Returns: boolean };
      avatar_can_remove: { Args: { p_name: string }; Returns: boolean };
      avatar_can_upload: { Args: { p_name: string }; Returns: boolean };
      block_withdrawal_address: {
        Args: { p_address: string; p_reason: string };
        Returns: undefined;
      };
      cancel_my_demo_order: { Args: { p_order: number }; Returns: undefined };
      cancel_my_house_order: { Args: { p_order: number }; Returns: undefined };
      cancel_trade: {
        Args: { p_reason: string; p_request_id: string; p_trade_id: number };
        Returns: number;
      };
      cancel_withdrawal: {
        Args: { p_withdrawal_id: number };
        Returns: undefined;
      };
      cancel_withdrawal_address_request: {
        Args: { p_address_id: number };
        Returns: undefined;
      };
      cancel_withdrawal_batch: {
        Args: { p_batch_id: number; p_reason: string; p_request_id: string };
        Returns: number;
      };
      check_my_password: { Args: { p_password: string }; Returns: boolean };
      check_my_security_code: { Args: { p_code: string }; Returns: boolean };
      check_username: { Args: { p_username: string }; Returns: string };
      claim_academy_certificate: {
        Args: { p_name_kind: string; p_path_id: number };
        Returns: string;
      };
      claim_notification_digest: { Args: { p_limit?: number }; Returns: Json };
      claim_notification_email: { Args: { p_limit?: number }; Returns: Json };
      claim_notification_push: { Args: { p_limit?: number }; Returns: Json };
      close_my_support_ticket: {
        Args: { p_ticket_id: number };
        Returns: undefined;
      };
      close_trade: {
        Args: {
          p_note_ar: string;
          p_note_en: string;
          p_over_limit_reason: string;
          p_proof_path: string;
          p_request_id: string;
          p_result_percent: string;
          p_trade_id: number;
        };
        Returns: number;
      };
      close_trade_entry: {
        Args: { p_reason: string; p_request_id: string; p_trade_id: number };
        Returns: undefined;
      };
      confirm_email_code: {
        Args: { p_code: string; p_purpose: string; p_target_id: number };
        Returns: string;
      };
      confirm_my_casino_age: { Args: { p_min_age: number }; Returns: undefined };
      consume_web3_challenge: {
        Args: { p_nonce: string; p_secret_hash: string; p_user: string };
        Returns: Json;
      };
      continue_my_casino_session: { Args: never; Returns: undefined };
      correct_trade_result: {
        Args: {
          p_reason: string;
          p_request_id: string;
          p_result_percent: string;
          p_trade_id: number;
        };
        Returns: number;
      };
      create_trade: {
        Args: {
          p_allow_auto: boolean;
          p_cap: string;
          p_code: string;
          p_entry_closes_at: string;
          p_entry_opens_at: string;
          p_instrument: string;
          p_max_loss_percent: string;
          p_max_per_user: string;
          p_min_level?: string;
          p_min_per_user: string;
          p_note_ar: string;
          p_note_en: string;
          p_quota_exempt: boolean;
          p_request_id: string;
          p_stop_loss_level: string;
        };
        Returns: number;
      };
      create_withdrawal_batch: {
        Args: { p_request_id: string; p_withdrawal_ids: number[] };
        Returns: number;
      };
      demo_apply_market: {
        Args: { p_candles: Json; p_price: string; p_symbol: string };
        Returns: number;
      };
      demo_close_position: {
        Args: {
          p_percent: string;
          p_position: number;
          p_price: string;
          p_request_id: string;
          p_symbol: string;
          p_user: string;
        };
        Returns: number;
      };
      demo_market_symbols: { Args: never; Returns: string[] };
      demo_open_position: {
        Args: {
          p_competition?: number;
          p_leverage: number;
          p_margin: string;
          p_price: string;
          p_request_id: string;
          p_side: string;
          p_stop_loss: string;
          p_symbol: string;
          p_take_profit: string;
          p_user: string;
        };
        Returns: number;
      };
      demo_place_order: {
        Args: {
          p_competition?: number;
          p_level: string;
          p_leverage: number;
          p_margin: string;
          p_order_type: string;
          p_price: string;
          p_request_id: string;
          p_side: string;
          p_stop_loss: string;
          p_symbol: string;
          p_take_profit: string;
          p_user: string;
        };
        Returns: number;
      };
      find_trade_by_code: {
        Args: { p_code: string };
        Returns: {
          id: number;
        }[];
      };
      finish_notification_digest: {
        Args: {
          p_id: string;
          p_provider_id?: string;
          p_result: string;
          p_token: string;
        };
        Returns: boolean;
      };
      finish_notification_email: {
        Args: {
          p_id: string;
          p_provider_id?: string;
          p_result: string;
          p_token: string;
        };
        Returns: boolean;
      };
      finish_notification_push: {
        Args: { p_id: string; p_result: string; p_token: string };
        Returns: boolean;
      };
      freeze_account: {
        Args: {
          p_ends_at: string;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      get_academy: { Args: never; Returns: Json };
      get_academy_certificate: { Args: { p_code: string }; Returns: Json };
      get_academy_course: { Args: { p_course_id: number }; Returns: Json };
      get_academy_lesson: { Args: { p_lesson_id: number }; Returns: Json };
      get_academy_quiz: { Args: { p_quiz_id: number }; Returns: Json };
      get_casino_demo_rise_terms: {
        Args: never;
        Returns: {
          default_target: string;
          house_edge: string;
          max_target: string;
          min_bet: string;
          min_target: string;
          open: boolean;
        }[];
      };
      get_casino_demo_roll_terms: {
        Args: never;
        Returns: {
          default_chance: string;
          house_edge: string;
          max_chance: string;
          max_multiplier: string;
          min_bet: string;
          min_chance: string;
          open: boolean;
        }[];
      };
      get_casino_demo_wheel_terms: {
        Args: never;
        Returns: {
          min_bet: string;
          open: boolean;
          segments: string[];
          table_id: number;
          win_chance: string;
        }[];
      };
      get_casino_disclosure: {
        Args: never;
        Returns: {
          accepted_at: string;
          body_ar: string;
          body_en: string;
          published_at: string;
          version: number;
        }[];
      };
      get_competition_board: {
        Args: { p_competition: number; p_limit?: number };
        Returns: {
          avatar_path: string;
          is_me: boolean;
          level: string;
          place: number;
          prize: string;
          qualified: boolean;
          return_percent: string;
          team_rank: string;
          trades: number;
          username: string;
        }[];
      };
      get_competitions: {
        Args: never;
        Returns: {
          can_join: boolean;
          description_ar: string;
          description_en: string;
          ends_at: string;
          entries: number;
          id: number;
          join_until: string;
          joined: boolean;
          min_trades: number;
          my_place: number;
          my_prize: string;
          my_prize_status: string;
          my_return_percent: string;
          my_trades: number;
          my_value: string;
          phase: string;
          places: string[];
          start_balance: string;
          starts_at: string;
          status: string;
          title_ar: string;
          title_en: string;
        }[];
      };
      get_demo_challenge_rules: { Args: never; Returns: Json };
      get_demo_instruments: {
        Args: never;
        Returns: {
          max_leverage: number;
          max_margin: string;
          max_open_positions: number;
          min_margin: string;
          price: string;
          price_at: string;
          spread_percent: string;
          stop_out_percent: string;
          symbol: string;
        }[];
      };
      get_demo_order_rules: {
        Args: never;
        Returns: {
          days: number;
          open: boolean;
        }[];
      };
      get_demo_trade_cards: {
        Args: never;
        Returns: {
          allow_auto: boolean;
          code: string;
          entry_closes_at: string;
          entry_opens_at: string;
          id: number;
          instrument: string;
          max_loss_percent: string;
          max_per_user: string;
          min_per_user: string;
          my_allowed: string;
          my_amount: string;
          note_ar: string;
          note_en: string;
          phase: string;
          stop_loss_level: string;
        }[];
      };
      get_house_disclosure: {
        Args: never;
        Returns: {
          accepted_at: string;
          body_ar: string;
          body_en: string;
          published_at: string;
          version: number;
        }[];
      };
      get_instruments: {
        Args: never;
        Returns: {
          category: string;
          is_enabled: boolean;
          key: string;
        }[];
      };
      get_inviter: {
        Args: { p_code: string };
        Returns: {
          avatar_path: string;
          username: string;
        }[];
      };
      get_lesson_task: { Args: { p_lesson_id: number }; Returns: Json };
      get_level_rules: {
        Args: never;
        Returns: {
          average_days: number;
          downgrade_days: number;
          notice_days: number;
        }[];
      };
      get_level_table: {
        Args: never;
        Returns: {
          level: string;
          min_capital: string;
          performance_fee: string;
          trade_cap: string;
          weekly_trades: string;
        }[];
      };
      get_monthly_board: {
        Args: { p_kind: string; p_limit?: number; p_previous?: boolean };
        Returns: {
          avatar_path: string;
          is_me: boolean;
          level: string;
          place: number;
          prize: string;
          qualified: boolean;
          score: number;
          team_rank: string;
          username: string;
        }[];
      };
      get_monthly_board_info: {
        Args: { p_kind: string; p_previous?: boolean };
        Returns: {
          ends_at: string;
          is_open: boolean;
          kind: string;
          min_score: number;
          month: string;
          my_place: number;
          my_prize: string;
          my_prize_status: string;
          my_score: number;
          phase: string;
          places: string[];
          ranked: number;
          starts_at: string;
        }[];
      };
      get_my_academy_certificates: { Args: never; Returns: Json };
      get_my_account_setup: {
        Args: never;
        Returns: {
          needs_password: boolean;
          username: string;
        }[];
      };
      get_my_activity_visibility: { Args: never; Returns: boolean };
      get_my_auto_participation: {
        Args: never;
        Returns: {
          enabled: boolean;
          enabled_at: string;
          instruments: string[];
          percent: string;
        }[];
      };
      get_my_balance_trend: {
        Args: { p_days?: number };
        Returns: {
          day: string;
          total: string;
        }[];
      };
      get_my_balances: {
        Args: never;
        Returns: {
          available: string;
          casino: string;
          in_positions: string;
          in_trades: string;
          pending_rewards: string;
          pending_withdrawal: string;
          total: string;
        }[];
      };
      get_my_casino_demo_rounds: {
        Args: { p_before?: number; p_limit: number };
        Returns: {
          bet: string;
          client_seed: string;
          created_at: string;
          game: string;
          id: number;
          multiplier: string;
          nonce: number;
          payout: string;
          result: number;
          rise_edge: string;
          rise_stop: string;
          rise_target: string;
          roll_over: boolean;
          seed_id: number;
          server_seed: string;
          server_seed_hash: string;
          threshold: number;
          wheel_segment: number;
          wheel_segments: string[];
          wheel_table_id: number;
          win_chance: string;
          won: boolean;
        }[];
      };
      get_my_casino_demo_wallet: {
        Args: never;
        Returns: {
          chips: string;
          next_reset_at: string;
          period_result: string;
          period_started_at: string;
          starting_chips: string;
        }[];
      };
      get_my_casino_money_limits: {
        Args: never;
        Returns: {
          amount: string;
          kind: string;
          pending_amount: string;
          pending_at: string;
          pending_removal: boolean;
          period_started_at: string;
          used: string;
        }[];
      };
      get_my_casino_real_rounds: {
        Args: { p_before?: number; p_limit: number };
        Returns: {
          bet: string;
          client_seed: string;
          created_at: string;
          game: string;
          id: number;
          multiplier: string;
          nonce: number;
          payout: string;
          result: number;
          rise_edge: string;
          rise_stop: string;
          rise_target: string;
          roll_over: boolean;
          seed_id: number;
          server_seed: string;
          server_seed_hash: string;
          threshold: number;
          wheel_segment: number;
          wheel_segments: string[];
          wheel_table_id: number;
          win_chance: string;
          won: boolean;
        }[];
      };
      get_my_casino_real_status: {
        Args: never;
        Returns: {
          available: string;
          blockers: string[];
          casino: string;
          closed_reason: string;
          max_payout: string;
          open: boolean;
          open_games: string[];
        }[];
      };
      get_my_casino_safety: {
        Args: never;
        Returns: {
          age_confirmed: boolean;
          break_periods: string[];
          can_reopen: boolean;
          country_blocked: boolean;
          exclusion_periods: string[];
          locked_kind: string;
          locked_permanent: boolean;
          locked_until: string;
          min_age: number;
          raise_wait: string;
          reminder_default_minutes: number;
          reminder_due: boolean;
          reminder_minutes: number;
          reminder_pending_at: string;
          reminder_pending_minutes: number;
          reopens_at: string;
          session_minutes: number;
          session_pending_at: string;
          session_pending_minutes: number;
          session_pending_removal: boolean;
          session_result: string;
          session_result_real: string;
          session_started_at: string;
        }[];
      };
      get_my_casino_seeds: {
        Args: { p_limit?: number; p_space: string };
        Returns: {
          client_seed: string;
          created_at: string;
          id: number;
          next_nonce: number;
          revealed_at: string;
          server_seed: string;
          server_seed_hash: string;
        }[];
      };
      get_my_challenge_prizes: {
        Args: never;
        Returns: {
          amount: string;
          challenge_id: number;
          expires_at: string;
          status: string;
        }[];
      };
      get_my_challenges: {
        Args: never;
        Returns: {
          description_ar: string;
          description_en: string;
          ends_at: string;
          icon: string;
          id: number;
          reward: string;
          starts_at: string;
          state: string;
          tasks: Json;
          title_ar: string;
          title_en: string;
        }[];
      };
      get_my_competition_account: {
        Args: { p_competition: number };
        Returns: {
          available: string;
          in_trades: string;
          min_trades: number;
          place: number;
          return_percent: string;
          start_balance: string;
          trades: number;
          trading: boolean;
          value: string;
        }[];
      };
      get_my_delivery_schedule: { Args: never; Returns: Json };
      get_my_demo_auto_participation: {
        Args: never;
        Returns: {
          enabled: boolean;
          enabled_at: string;
          instruments: string[];
          percent: string;
        }[];
      };
      get_my_demo_history: {
        Args: { p_before?: number; p_limit: number };
        Returns: {
          available_change: string;
          code: string;
          created_at: string;
          id: number;
          in_trades_change: string;
          instrument: string;
          kind: string;
          total_change: string;
        }[];
      };
      get_my_demo_orders: {
        Args: { p_competition?: number };
        Returns: {
          ended_at: string;
          expires_at: string;
          id: number;
          level: string;
          leverage: number;
          margin: string;
          order_type: string;
          placed_at: string;
          position_id: number;
          side: string;
          status: string;
          stop_loss: string;
          symbol: string;
          take_profit: string;
        }[];
      };
      get_my_demo_positions: {
        Args: { p_competition?: number };
        Returns: {
          close_reason: string;
          closed_at: string;
          closed_pnl: string;
          entry_price: string;
          id: number;
          initial_margin: string;
          leverage: number;
          margin: string;
          market_price: string;
          market_price_at: string;
          note: string;
          open_pnl: string;
          opened_at: string;
          side: string;
          size: string;
          status: string;
          stop_loss: string;
          stop_out_price: string;
          symbol: string;
          take_profit: string;
        }[];
      };
      get_my_demo_stats: {
        Args: never;
        Returns: {
          best: string;
          closed_count: number;
          curve: Json;
          losses: number;
          max_drawdown_percent: string;
          period_started_at: string;
          start_balance: string;
          total_pnl: string;
          win_rate: string;
          wins: number;
          worst: string;
        }[];
      };
      get_my_demo_summary: {
        Args: never;
        Returns: {
          amount: string;
          closed_trades: number;
          if_real_net: string;
          level: string;
          level_weekly_trades: number;
          losses: number;
          needed: number;
          note_ar: string;
          note_en: string;
          summary_open: boolean;
          week_joined: number;
          wins: number;
        }[];
      };
      get_my_demo_trades: {
        Args: never;
        Returns: {
          amount: string;
          closed_at: string;
          code: string;
          corrected: boolean;
          entry_closes_at: string;
          fee: string;
          fee_percent: string;
          instrument: string;
          joined_at: string;
          loss: string;
          max_loss_percent: string;
          net: string;
          participation_id: number;
          phase: string;
          profit: string;
          result_percent: string;
          returned: string;
          source: string;
          status: string;
          stop_loss_level: string;
          trade_id: number;
        }[];
      };
      get_my_demo_wallet: {
        Args: never;
        Returns: {
          available: string;
          in_trades: string;
          next_reset_at: string;
          performance_fee: string;
          period_result: string;
          period_started_at: string;
          starting_balance: string;
          total: string;
        }[];
      };
      get_my_deposit_address: {
        Args: never;
        Returns: {
          address: string;
          currency: string;
        }[];
      };
      get_my_house_desk: {
        Args: { p_before_order?: number; p_before_position?: number };
        Returns: Json;
      };
      get_my_house_eligibility: { Args: never; Returns: string[] };
      get_my_house_session: { Args: { p_position?: number }; Returns: Json };
      get_my_kyc: {
        Args: never;
        Returns: {
          can_submit: boolean;
          daily_limit: number;
          document_type: string;
          reason: string;
          status: string;
          submissions_today: number;
          submitted_at: string;
        }[];
      };
      get_my_level: {
        Args: never;
        Returns: {
          capital_average: string;
          downgrade_at: string;
          downgrade_to: string;
          level: string;
          next_level: string;
          next_min_capital: string;
          pinned: boolean;
          pinned_until: string;
        }[];
      };
      get_my_notification_preferences: {
        Args: never;
        Returns: {
          category: string;
          channel: string;
          enabled: boolean;
          locked: boolean;
        }[];
      };
      get_my_notifications: {
        Args: { p_before?: number; p_category?: string; p_limit?: number };
        Returns: {
          category: string;
          created_at: string;
          event: string;
          id: number;
          payload: Json;
          read_at: string;
        }[];
      };
      get_my_profile: {
        Args: never;
        Returns: {
          avatar_path: string;
          next_change_at: string;
          username: string;
          username_changed_at: string;
        }[];
      };
      get_my_rank: {
        Args: never;
        Returns: {
          direct_active: number;
          downgrade_at: string;
          downgrade_to: string;
          next_direct_active: number;
          next_rank: string;
          next_second_active: number;
          pinned: boolean;
          pinned_until: string;
          rewards_suspended: boolean;
          second_active: number;
          team_rank: string;
        }[];
      };
      get_my_sign_in_methods: {
        Args: never;
        Returns: {
          google_email: string;
          has_email: boolean;
          has_password: boolean;
        }[];
      };
      get_my_standing: { Args: never; Returns: string };
      get_my_support_house_positions: {
        Args: never;
        Returns: {
          id: number;
          opened_at: string;
          symbol: string;
        }[];
      };
      get_my_support_ticket: { Args: { p_ticket_id: number }; Returns: Json };
      get_my_support_tickets: {
        Args: never;
        Returns: {
          category: string;
          created_at: string;
          id: number;
          messages: number;
          status: string;
          subject: string;
          updated_at: string;
        }[];
      };
      get_my_suspension: {
        Args: never;
        Returns: {
          ends_at: string;
          suspended: boolean;
        }[];
      };
      get_my_team: {
        Args: never;
        Returns: {
          active_days: number;
          direct_active: number;
          direct_total: number;
          referral_code: string;
          rewards_on: boolean;
          second_active: number;
          second_total: number;
          team_rank: string;
        }[];
      };
      get_my_team_members: {
        Args: { p_generation: number; p_limit?: number };
        Returns: {
          is_active: boolean;
          joined_at: string;
          rewards: string;
          short_name: string;
        }[];
      };
      get_my_trade_result_this_week: { Args: never; Returns: string };
      get_my_trades: {
        Args: never;
        Returns: {
          amount: string;
          closed_at: string;
          code: string;
          corrected: boolean;
          entry_closes_at: string;
          fee: string;
          fee_percent: string;
          instrument: string;
          joined_at: string;
          loss: string;
          max_loss_percent: string;
          net: string;
          participation_id: number;
          phase: string;
          profit: string;
          result_percent: string;
          returned: string;
          source: string;
          status: string;
          stop_loss_level: string;
          trade_id: number;
        }[];
      };
      get_my_trading_limits: {
        Args: never;
        Returns: {
          available: string;
          kill_switch: boolean;
          level: string;
          level_trade_cap: string;
          performance_fee: string;
          trades_open: boolean;
          used_this_week: number;
          weekly_trades: number;
        }[];
      };
      get_my_unread_count: { Args: never; Returns: number };
      get_my_wallet_history: {
        Args: {
          p_before?: number;
          p_category?: string;
          p_from?: string;
          p_limit?: number;
          p_to?: string;
        };
        Returns: {
          account: string;
          amount: string;
          category: string;
          created_at: string;
          entry_id: number;
          tx_hash: string;
          type: string;
        }[];
      };
      get_my_wallet_stats: {
        Args: never;
        Returns: {
          challenge_rewards: string;
          deposits: string;
          joining_rewards: string;
          performance_fees: string;
          referral_rewards_gen1: string;
          referral_rewards_gen2: string;
          trade_result: string;
          trade_result_this_month: string;
          withdrawal_fees: string;
          withdrawals: string;
        }[];
      };
      get_my_web3_deposit_minimum: { Args: never; Returns: string };
      get_my_web3_deposit_status: { Args: { p_hash: string }; Returns: string };
      get_my_web3_wallet: {
        Args: never;
        Returns: {
          address: string;
          verified_at: string;
        }[];
      };
      get_my_withdrawal_addresses: {
        Args: never;
        Returns: {
          address: string;
          code_expires_at: string;
          created_at: string;
          frozen_until: string;
          id: number;
          is_change: boolean;
          review_reason: string;
          reviewed_at: string;
          status: string;
        }[];
      };
      get_my_withdrawal_limits: {
        Args: never;
        Returns: {
          address_locked: boolean;
          available: string;
          daily_amount_limit: string;
          daily_amount_used: string;
          daily_count_limit: number;
          daily_count_used: number;
          fee_percent: string;
          frozen_until: string;
          kyc_approved: boolean;
          min_amount: string;
          open: boolean;
          paused: boolean;
          user_paused: boolean;
        }[];
      };
      get_my_withdrawals: {
        Args: never;
        Returns: {
          address: string;
          amount: string;
          code_expires_at: string;
          created_at: string;
          end_reason: string;
          fee: string;
          fee_percent: string;
          finished_at: string;
          id: number;
          net: string;
          status: string;
          tx_hash: string;
        }[];
      };
      get_platform_notice: { Args: never; Returns: Json };
      get_published_house_rules: { Args: never; Returns: Json };
      get_recent_activity: {
        Args: never;
        Returns: {
          avatar_path: string;
          happened_at: string;
          kind: string;
          username: string;
        }[];
      };
      get_settings: {
        Args: never;
        Returns: {
          allows_unlimited: boolean;
          category: string;
          effective_at: string;
          increase_needs_notice: boolean;
          key: string;
          max_value: string;
          min_value: string;
          next_effective_at: string;
          next_value: Json;
          unit: string;
          value: Json;
          value_type: string;
          version_id: number;
        }[];
      };
      get_support_info: {
        Args: never;
        Returns: {
          accepting: boolean;
          daily_messages: number;
          daily_tickets: number;
          files_per_message: number;
          messages_today: number;
          open_now: number;
          open_tickets: number;
          response_hours: number;
          tickets_today: number;
        }[];
      };
      get_team_ranks: {
        Args: never;
        Returns: {
          direct_active: number;
          first_share: string;
          second_active: number;
          second_share: string;
          team_rank: string;
        }[];
      };
      get_trade_cards: {
        Args: never;
        Returns: {
          allow_auto: boolean;
          cap: string;
          code: string;
          entry_closes_at: string;
          entry_opens_at: string;
          id: number;
          instrument: string;
          locked: boolean;
          max_loss_percent: string;
          max_per_user: string;
          min_level: string;
          min_per_user: string;
          my_allowed: string;
          my_amount: string;
          note_ar: string;
          note_en: string;
          phase: string;
          quota_exempt: boolean;
          remaining: string;
          stop_loss_level: string;
        }[];
      };
      has_my_push_subscription: {
        Args: { p_endpoint: string };
        Returns: boolean;
      };
      health_check: { Args: never; Returns: boolean };
      house_apply_market: {
        Args: { p_candles: Json; p_prices: Json; p_symbol: string };
        Returns: string;
      };
      house_close_position: {
        Args: {
          p_percent: string;
          p_position: number;
          p_prices: Json;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      house_market_symbols: {
        Args: never;
        Returns: {
          second_source: string;
          symbol: string;
        }[];
      };
      house_open_position: {
        Args: {
          p_leverage: number;
          p_margin: string;
          p_max_deviation: string;
          p_prices: Json;
          p_request_id: string;
          p_shown_price: string;
          p_side: string;
          p_stop_loss: string;
          p_symbol: string;
          p_take_profit: string;
          p_user: string;
        };
        Returns: number;
      };
      house_place_order: {
        Args: {
          p_level: string;
          p_leverage: number;
          p_margin: string;
          p_order_type: string;
          p_prices: Json;
          p_request_id: string;
          p_side: string;
          p_stop_loss: string;
          p_symbol: string;
          p_take_profit: string;
          p_user: string;
        };
        Returns: number;
      };
      house_quote: { Args: { p_prices: Json; p_symbol: string }; Returns: Json };
      house_record_prices: {
        Args: { p_prices: Json; p_symbol: string };
        Returns: string;
      };
      house_second_source: { Args: never; Returns: string };
      i_have_permission: { Args: { p_permission: string }; Returns: boolean };
      issue_web3_challenge: {
        Args: {
          p_address: string;
          p_message: string;
          p_nonce: string;
          p_secret_hash: string;
          p_user: string;
        };
        Returns: undefined;
      };
      join_competition: { Args: { p_competition: number }; Returns: number };
      join_demo_trade: {
        Args: { p_amount: string; p_code: string; p_request_id: string };
        Returns: number;
      };
      join_trade: {
        Args: { p_amount: string; p_code: string; p_request_id: string };
        Returns: number;
      };
      kyc_can_open: { Args: { p_name: string }; Returns: boolean };
      kyc_can_upload: { Args: { p_name: string }; Returns: boolean };
      lift_suspension: {
        Args: { p_reason: string; p_request_id: string; p_user: string };
        Returns: number;
      };
      mark_my_notifications_read: {
        Args: { p_ids?: number[] };
        Returns: number;
      };
      mark_trade_executed: {
        Args: { p_request_id: string; p_trade_id: number };
        Returns: undefined;
      };
      note_password_failure: { Args: { p_email: string }; Returns: boolean };
      open_house_support_ticket: {
        Args: {
          p_body: string;
          p_folder: string;
          p_house_position_id: number;
          p_request_id: string;
          p_subject: string;
        };
        Returns: number;
      };
      open_support_ticket: {
        Args: {
          p_body: string;
          p_category: string;
          p_folder: string;
          p_request_id: string;
          p_subject: string;
          p_trade_id: number;
        };
        Returns: number;
      };
      password_sign_in_open: { Args: { p_email: string }; Returns: boolean };
      play_casino_demo_rise: {
        Args: { p_bet: string; p_request_id: string; p_target: string };
        Returns: {
          chips: string;
          nonce: number;
          payout: string;
          round_id: number;
          seed_id: number;
          stop: string;
          target: string;
          win_chance: string;
          won: boolean;
        }[];
      };
      play_casino_demo_roll: {
        Args: {
          p_bet: string;
          p_over: boolean;
          p_request_id: string;
          p_threshold: number;
        };
        Returns: {
          chips: string;
          multiplier: string;
          nonce: number;
          payout: string;
          result: number;
          round_id: number;
          seed_id: number;
          win_chance: string;
          won: boolean;
        }[];
      };
      play_casino_demo_wheel: {
        Args: { p_bet: string; p_request_id: string; p_table: number };
        Returns: {
          chips: string;
          multiplier: string;
          nonce: number;
          payout: string;
          round_id: number;
          seed_id: number;
          segment: number;
          won: boolean;
        }[];
      };
      play_casino_real_rise: {
        Args: { p_bet: string; p_request_id: string; p_target: string };
        Returns: {
          balance: string;
          nonce: number;
          payout: string;
          round_id: number;
          seed_id: number;
          stop: string;
          target: string;
          win_chance: string;
          won: boolean;
        }[];
      };
      play_casino_real_roll: {
        Args: {
          p_bet: string;
          p_over: boolean;
          p_request_id: string;
          p_threshold: number;
        };
        Returns: {
          balance: string;
          multiplier: string;
          nonce: number;
          payout: string;
          result: number;
          round_id: number;
          seed_id: number;
          win_chance: string;
          won: boolean;
        }[];
      };
      play_casino_real_wheel: {
        Args: { p_bet: string; p_request_id: string; p_table: number };
        Returns: {
          balance: string;
          multiplier: string;
          nonce: number;
          payout: string;
          round_id: number;
          seed_id: number;
          segment: number;
          won: boolean;
        }[];
      };
      preview_reviewed_withdrawal: {
        Args: { p_amount: string };
        Returns: {
          address: string;
          amount: string;
          fee: string;
          fee_percent: string;
          net: string;
        }[];
      };
      preview_trade_result: {
        Args: { p_result_percent: string; p_trade_id: number };
        Returns: {
          amount: string;
          change: string;
          email: string;
          fee: string;
          first_share: string;
          loss: string;
          net: string;
          participation_id: number;
          profit: string;
          returned: string;
          second_share: string;
          shortfall: string;
        }[];
      };
      preview_withdrawal: {
        Args: { p_amount: string };
        Returns: {
          amount: string;
          fee: string;
          fee_percent: string;
          net: string;
        }[];
      };
      read_web3_challenge: {
        Args: { p_nonce: string; p_secret_hash: string; p_user: string };
        Returns: {
          address: string;
          message: string;
        }[];
      };
      record_deposit: {
        Args: {
          p_address: string;
          p_amount: string;
          p_currency: string;
          p_fee: string;
          p_payment_id: string;
          p_provider: string;
          p_received_at?: string;
          p_tx_hash?: string;
        };
        Returns: number;
      };
      record_device_signal: {
        Args: {
          p_country: string;
          p_device: string;
          p_fingerprint: string;
          p_ip: string;
          p_issued_at: number;
          p_signature: string;
        };
        Returns: number;
      };
      record_web3_session: {
        Args: { p_address: string; p_session: string; p_user: string };
        Returns: boolean;
      };
      record_withdrawal_check: {
        Args: {
          p_amount: string;
          p_block: string;
          p_detail: string;
          p_from: string;
          p_outcome: string;
          p_to: string;
          p_tx_hash: string;
          p_withdrawal_id: number;
        };
        Returns: string;
      };
      record_withdrawal_txids: {
        Args: { p_items: Json; p_request_id: string };
        Returns: number;
      };
      register_my_push_subscription: {
        Args: { p_auth: string; p_endpoint: string; p_p256dh: string };
        Returns: boolean;
      };
      release_held_deposit: {
        Args: {
          p_amount?: string;
          p_deposit_id: number;
          p_reason: string;
          p_request_id: string;
          p_user_id?: string;
        };
        Returns: number;
      };
      remove_my_push_subscription: {
        Args: { p_endpoint: string };
        Returns: undefined;
      };
      remove_web3_wallet: { Args: never; Returns: undefined };
      remove_withdrawal_sender: {
        Args: { p_address: string };
        Returns: undefined;
      };
      reply_my_support_ticket: {
        Args: {
          p_body: string;
          p_folder: string;
          p_request_id: string;
          p_ticket_id: number;
        };
        Returns: number;
      };
      request_my_casino_reopen: {
        Args: { p_request_id: string };
        Returns: string;
      };
      request_reviewed_withdrawal: {
        Args: {
          p_address: string;
          p_amount: string;
          p_fee_percent: string;
          p_request_id: string;
        };
        Returns: number;
      };
      request_withdrawal: {
        Args: { p_amount: string; p_request_id: string };
        Returns: number;
      };
      request_withdrawal_address: {
        Args: { p_address: string; p_request_id: string };
        Returns: number;
      };
      reset_my_casino_demo: {
        Args: { p_request_id: string };
        Returns: undefined;
      };
      reset_my_demo: { Args: { p_request_id: string }; Returns: undefined };
      return_withdrawal: {
        Args: {
          p_reason: string;
          p_request_id: string;
          p_withdrawal_id: number;
        };
        Returns: undefined;
      };
      reverse_referral_shares: {
        Args: {
          p_reason: string;
          p_referee: string;
          p_referrer: string;
          p_request_id: string;
        };
        Returns: string;
      };
      review_device_flag: {
        Args: {
          p_kind: string;
          p_reason: string;
          p_request_id: string;
          p_subject: string;
          p_user: string;
        };
        Returns: number;
      };
      review_joining_reward: {
        Args: {
          p_id: number;
          p_reason: string;
          p_release: boolean;
          p_request_id: string;
        };
        Returns: string;
      };
      review_kyc: {
        Args: {
          p_approve: boolean;
          p_reason: string;
          p_request_id: string;
          p_submission_id: number;
        };
        Returns: string;
      };
      review_withdrawal_address: {
        Args: {
          p_address_id: number;
          p_approve: boolean;
          p_reason: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      review_withdrawals: {
        Args: {
          p_approve: boolean;
          p_reason: string;
          p_request_id: string;
          p_withdrawal_ids: number[];
        };
        Returns: number;
      };
      revoke_kyc: {
        Args: {
          p_reason: string;
          p_request_id: string;
          p_submission_id: number;
        };
        Returns: string;
      };
      rotate_my_casino_seed: {
        Args: { p_client_seed: string; p_space: string };
        Returns: {
          new_id: number;
          new_server_seed_hash: string;
          revealed_id: number;
          revealed_server_seed: string;
        }[];
      };
      save_lesson_progress: {
        Args: {
          p_completed: boolean;
          p_lesson_id: number;
          p_position_seconds: number;
        };
        Returns: undefined;
      };
      set_instrument_enabled: {
        Args: { p_enabled: boolean; p_key: string; p_reason: string };
        Returns: undefined;
      };
      set_my_activity_visibility: {
        Args: { p_show: boolean };
        Returns: boolean;
      };
      set_my_auto_participation: {
        Args: { p_enabled: boolean; p_instruments: string[]; p_percent: string };
        Returns: undefined;
      };
      set_my_avatar: { Args: { p_path: string }; Returns: undefined };
      set_my_casino_limit: {
        Args: { p_kind: string; p_minutes: number; p_request_id: string };
        Returns: string;
      };
      set_my_casino_money_limit: {
        Args: { p_amount: string; p_kind: string; p_request_id: string };
        Returns: string;
      };
      set_my_delivery_schedule: {
        Args: {
          p_digest_time?: string;
          p_quiet_end?: string;
          p_quiet_start?: string;
          p_timezone: string;
        };
        Returns: undefined;
      };
      set_my_demo_auto_participation: {
        Args: { p_enabled: boolean; p_instruments: string[]; p_percent: string };
        Returns: undefined;
      };
      set_my_demo_position_levels: {
        Args: { p_position: number; p_stop_loss: string; p_take_profit: string };
        Returns: undefined;
      };
      set_my_demo_position_note: {
        Args: { p_note: string; p_position: number };
        Returns: undefined;
      };
      set_my_house_position_levels: {
        Args: { p_position: number; p_stop_loss: string; p_take_profit: string };
        Returns: undefined;
      };
      set_my_language: { Args: { p_language: string }; Returns: undefined };
      set_my_notification_preference: {
        Args: { p_category: string; p_channel: string; p_enabled: boolean };
        Returns: undefined;
      };
      set_my_username: {
        Args: { p_request_id: string; p_username: string };
        Returns: string;
      };
      set_referral_rewards_suspended: {
        Args: {
          p_reason: string;
          p_request_id: string;
          p_suspend: boolean;
          p_user: string;
        };
        Returns: number;
      };
      set_settings: {
        Args: {
          p_changes: Json;
          p_effective_at?: string;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      set_user_level_pin: {
        Args: {
          p_level: string;
          p_reason: string;
          p_request_id: string;
          p_until: string;
          p_user: string;
        };
        Returns: number;
      };
      set_user_rank_pin: {
        Args: {
          p_rank: string;
          p_reason: string;
          p_request_id: string;
          p_until: string;
          p_user: string;
        };
        Returns: number;
      };
      set_withdrawal_user_controls: {
        Args: {
          p_address_locked: boolean;
          p_daily_amount_limit: string;
          p_daily_count_limit: number;
          p_email: string;
          p_paused: boolean;
          p_reason: string;
        };
        Returns: undefined;
      };
      settle_referral: { Args: { p_code: string }; Returns: string };
      start_academy_quiz: { Args: { p_quiz_id: number }; Returns: number };
      start_my_casino_block: {
        Args: { p_kind: string; p_period: string; p_request_id: string };
        Returns: string;
      };
      submit_academy_quiz: {
        Args: { p_answers: Json; p_attempt_id: number };
        Returns: Json;
      };
      submit_kyc: {
        Args: {
          p_birth_date: string;
          p_country: string;
          p_document_type: string;
          p_folder: string;
          p_full_name: string;
          p_id_number: string;
          p_request_id: string;
        };
        Returns: number;
      };
      support_can_open: { Args: { p_name: string }; Returns: boolean };
      support_can_upload: { Args: { p_name: string }; Returns: boolean };
      suspend_user: {
        Args: {
          p_ends_at: string;
          p_reason: string;
          p_request_id: string;
          p_user: string;
        };
        Returns: number;
      };
      transfer_from_casino: {
        Args: { p_amount: string; p_request_id: string };
        Returns: {
          available: string;
          casino: string;
          transaction_id: number;
        }[];
      };
      transfer_to_casino: {
        Args: { p_amount: string; p_request_id: string };
        Returns: {
          available: string;
          casino: string;
          transaction_id: number;
        }[];
      };
      unblock_withdrawal_address: {
        Args: { p_address: string };
        Returns: undefined;
      };
      unlink_my_google: { Args: never; Returns: undefined };
      update_trade_limits: {
        Args: {
          p_cap: string;
          p_max_loss_percent: string;
          p_reason: string;
          p_request_id: string;
          p_stop_loss_level: string;
          p_trade_id: number;
        };
        Returns: undefined;
      };
      watcher_addresses: { Args: never; Returns: string[] };
      watcher_advance: {
        Args: { p_from: number; p_to: number };
        Returns: boolean;
      };
      watcher_cursor: { Args: never; Returns: number };
      watcher_withdrawal_checks: {
        Args: never;
        Returns: {
          address: string;
          id: number;
          net: string;
          tx_hash: string;
        }[];
      };
      watcher_withdrawal_senders: { Args: never; Returns: string[] };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
