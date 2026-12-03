export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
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
      chain_scan_state: {
        Row: {
          chain: string;
          last_block: number | null;
          updated_at: string;
        };
        Insert: {
          chain: string;
          last_block?: number | null;
          updated_at?: string;
        };
        Update: {
          chain?: string;
          last_block?: number | null;
          updated_at?: string;
        };
        Relationships: [];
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
          created_at: string;
          id: string;
          referral_code: string;
          referral_settled_at: string | null;
          referrer_id: string | null;
        };
        Insert: {
          created_at?: string;
          id: string;
          referral_code: string;
          referral_settled_at?: string | null;
          referrer_id?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          referral_code?: string;
          referral_settled_at?: string | null;
          referrer_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_referrer_id_fkey';
            columns: ['referrer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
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
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      get_my_balances: {
        Args: never;
        Returns: {
          available: string;
          in_trades: string;
          pending_rewards: string;
          pending_withdrawal: string;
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
      set_settings: {
        Args: {
          p_changes: Json;
          p_effective_at?: string;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      settle_referral: { Args: { p_code: string }; Returns: string };
      watcher_addresses: { Args: never; Returns: string[] };
      watcher_advance: {
        Args: { p_from: number; p_to: number };
        Returns: boolean;
      };
      watcher_cursor: { Args: never; Returns: number };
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
