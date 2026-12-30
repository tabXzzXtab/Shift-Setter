// GENERATED FILE -- do not edit by hand.
// Regenerate with `npm run types:gen` after every migration.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          deleted_at: string | null
          has_seen_tour: boolean
          id: string
          no_analytics: boolean
          role: Database["public"]["Enums"]["app_role"]
          super_admin: boolean
          tenant_id: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          has_seen_tour?: boolean
          id: string
          no_analytics?: boolean
          role?: Database["public"]["Enums"]["app_role"]
          super_admin?: boolean
          tenant_id?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          has_seen_tour?: boolean
          id?: string
          no_analytics?: boolean
          role?: Database["public"]["Enums"]["app_role"]
          super_admin?: boolean
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
        ]
      }
      analytics_event: {
        Row: {
          client_at: string
          duration_ms: number | null
          element: string | null
          id: number
          kind: string
          received_at: string
          role: Database["public"]["Enums"]["app_role"]
          screen: string
          scroll_y: number | null
          tenant_id: string
          vh: number | null
          visit_id: string
          vw: number | null
          x: number | null
          y: number | null
        }
        Insert: {
          client_at: string
          duration_ms?: number | null
          element?: string | null
          id?: never
          kind: string
          received_at?: string
          role: Database["public"]["Enums"]["app_role"]
          screen: string
          scroll_y?: number | null
          tenant_id?: string
          vh?: number | null
          visit_id: string
          vw?: number | null
          x?: number | null
          y?: number | null
        }
        Update: {
          client_at?: string
          duration_ms?: number | null
          element?: string | null
          id?: never
          kind?: string
          received_at?: string
          role?: Database["public"]["Enums"]["app_role"]
          screen?: string
          scroll_y?: number | null
          tenant_id?: string
          vh?: number | null
          visit_id?: string
          vw?: number | null
          x?: number | null
          y?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "analytics_event_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
        ]
      }
      arbetsdagbok: {
        Row: {
          covered: unknown
          generated_at: string
          generated_by: string
          id: string
          project_id: string
          tenant_id: string
        }
        Insert: {
          covered: unknown
          generated_at?: string
          generated_by: string
          id?: string
          project_id: string
          tenant_id: string
        }
        Update: {
          covered?: unknown
          generated_at?: string
          generated_by?: string
          id?: string
          project_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "arbetsdagbok_generated_by_fkey"
            columns: ["generated_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "arbetsdagbok_generated_by_fkey"
            columns: ["generated_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "arbetsdagbok_generated_by_fkey"
            columns: ["generated_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "arbetsdagbok_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "arbetsdagbok_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
          {
            foreignKeyName: "arbetsdagbok_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "arbetsdagbok_tenant_matches_project"
            columns: ["project_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      bolag_settings: {
        Row: {
          default_workers: number | null
          preset_1: number
          preset_2: number
          preset_3: number
          tenant_id: string
          updated_at: string
          updated_by: string | null
          work_years: number
          workers_1: number
          workers_2: number
          workers_3: number
          workers_4: number
          workers_5: number
        }
        Insert: {
          default_workers?: number | null
          preset_1?: number
          preset_2?: number
          preset_3?: number
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          work_years?: number
          workers_1?: number
          workers_2?: number
          workers_3?: number
          workers_4?: number
          workers_5?: number
        }
        Update: {
          default_workers?: number | null
          preset_1?: number
          preset_2?: number
          preset_3?: number
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          work_years?: number
          workers_1?: number
          workers_2?: number
          workers_3?: number
          workers_4?: number
          workers_5?: number
        }
        Relationships: [
          {
            foreignKeyName: "bolag_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
        ]
      }
      clock_edit: {
        Row: {
          edited_at: string
          edited_by: string
          field: string
          id: number
          new_value: string | null
          old_value: string | null
          tenant_id: string
          tilldelning_id: string
        }
        Insert: {
          edited_at?: string
          edited_by: string
          field: string
          id?: never
          new_value?: string | null
          old_value?: string | null
          tenant_id: string
          tilldelning_id: string
        }
        Update: {
          edited_at?: string
          edited_by?: string
          field?: string
          id?: never
          new_value?: string | null
          old_value?: string | null
          tenant_id?: string
          tilldelning_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "clock_edit_edited_by_fkey"
            columns: ["edited_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clock_edit_edited_by_fkey"
            columns: ["edited_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clock_edit_edited_by_fkey"
            columns: ["edited_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clock_edit_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clock_edit_tenant_matches_tilldelning"
            columns: ["tilldelning_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "tilldelning"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "clock_edit_tilldelning_id_fkey"
            columns: ["tilldelning_id"]
            isOneToOne: false
            referencedRelation: "my_shift"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clock_edit_tilldelning_id_fkey"
            columns: ["tilldelning_id"]
            isOneToOne: false
            referencedRelation: "tilldelning"
            referencedColumns: ["id"]
          },
        ]
      }
      day_review: {
        Row: {
          acted_at: string
          acted_by: string
          action: Database["public"]["Enums"]["review_action"]
          id: number
          note: string | null
          project_id: string
          tenant_id: string
          work_date: string
        }
        Insert: {
          acted_at?: string
          acted_by: string
          action: Database["public"]["Enums"]["review_action"]
          id?: never
          note?: string | null
          project_id: string
          tenant_id: string
          work_date: string
        }
        Update: {
          acted_at?: string
          acted_by?: string
          action?: Database["public"]["Enums"]["review_action"]
          id?: never
          note?: string | null
          project_id?: string
          tenant_id?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "day_review_acted_by_fkey"
            columns: ["acted_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "day_review_acted_by_fkey"
            columns: ["acted_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "day_review_acted_by_fkey"
            columns: ["acted_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "day_review_project_id_work_date_fkey"
            columns: ["project_id", "work_date"]
            isOneToOne: false
            referencedRelation: "day_history"
            referencedColumns: ["project_id", "work_date"]
          },
          {
            foreignKeyName: "day_review_project_id_work_date_fkey"
            columns: ["project_id", "work_date"]
            isOneToOne: false
            referencedRelation: "project_day"
            referencedColumns: ["project_id", "work_date"]
          },
          {
            foreignKeyName: "day_review_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "day_review_tenant_matches_project"
            columns: ["project_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      forval: {
        Row: {
          can_work: boolean
          tenant_id: string
          updated_at: string
          work_date: string
          worker_id: string
        }
        Insert: {
          can_work: boolean
          tenant_id: string
          updated_at?: string
          work_date: string
          worker_id: string
        }
        Update: {
          can_work?: boolean
          tenant_id?: string
          updated_at?: string
          work_date?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "forval_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "forval_tenant_matches_worker"
            columns: ["worker_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "forval_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["worker_id"]
          },
          {
            foreignKeyName: "forval_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "forval_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker_roster"
            referencedColumns: ["id"]
          },
        ]
      }
      notification: {
        Row: {
          account_id: string
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["notification_kind"]
          payload: Json
          read_at: string | null
          tenant_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["notification_kind"]
          payload?: Json
          read_at?: string | null
          tenant_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["notification_kind"]
          payload?: Json
          read_at?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_tenant_matches_account"
            columns: ["account_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      pass: {
        Row: {
          batch_id: string | null
          break_minutes: number
          created_at: string
          created_by: string
          deleted_at: string | null
          deleted_by: string | null
          end_time: string
          end_time_original: string
          headcount: number
          hours_manual: boolean
          id: string
          planned_hours: number
          project_id: string
          start_time: string
          start_time_original: string
          tenant_id: string
          work_date: string
        }
        Insert: {
          batch_id?: string | null
          break_minutes: number
          created_at?: string
          created_by: string
          deleted_at?: string | null
          deleted_by?: string | null
          end_time: string
          end_time_original: string
          headcount: number
          hours_manual?: boolean
          id?: string
          planned_hours: number
          project_id: string
          start_time: string
          start_time_original: string
          tenant_id: string
          work_date: string
        }
        Update: {
          batch_id?: string | null
          break_minutes?: number
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          deleted_by?: string | null
          end_time?: string
          end_time_original?: string
          headcount?: number
          hours_manual?: boolean
          id?: string
          planned_hours?: number
          project_id?: string
          start_time?: string
          start_time_original?: string
          tenant_id?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "pass_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pass_batch"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
          {
            foreignKeyName: "pass_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_tenant_matches_project"
            columns: ["project_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      pass_batch: {
        Row: {
          created_at: string
          created_by: string
          id: string
          project_id: string
          tenant_id: string
        }
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          project_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          project_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pass_batch_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
          {
            foreignKeyName: "pass_batch_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_tenant_matches_project"
            columns: ["project_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      pass_batch_handpick: {
        Row: {
          batch_id: string
          tenant_id: string
          worker_id: string
        }
        Insert: {
          batch_id: string
          tenant_id: string
          worker_id: string
        }
        Update: {
          batch_id?: string
          tenant_id?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "handpick_tenant_matches_batch"
            columns: ["batch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "pass_batch"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "handpick_tenant_matches_worker"
            columns: ["worker_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "pass_batch_handpick_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pass_batch"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_handpick_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_handpick_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["worker_id"]
          },
          {
            foreignKeyName: "pass_batch_handpick_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_batch_handpick_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker_roster"
            referencedColumns: ["id"]
          },
        ]
      }
      pass_block: {
        Row: {
          blocked_at: string
          pass_id: string
          tenant_id: string
          worker_id: string
        }
        Insert: {
          blocked_at?: string
          pass_id: string
          tenant_id: string
          worker_id: string
        }
        Update: {
          blocked_at?: string
          pass_id?: string
          tenant_id?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pass_block_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "open_pass"
            referencedColumns: ["pass_id"]
          },
          {
            foreignKeyName: "pass_block_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_block_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_block_tenant_matches_pass"
            columns: ["pass_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "pass_block_tenant_matches_worker"
            columns: ["worker_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "pass_block_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["worker_id"]
          },
          {
            foreignKeyName: "pass_block_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_block_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker_roster"
            referencedColumns: ["id"]
          },
        ]
      }
      pass_offer: {
        Row: {
          id: string
          offered_at: string
          pass_id: string
          responded_at: string | null
          state: Database["public"]["Enums"]["offer_state"]
          tenant_id: string
          worker_id: string
        }
        Insert: {
          id?: string
          offered_at?: string
          pass_id: string
          responded_at?: string | null
          state?: Database["public"]["Enums"]["offer_state"]
          tenant_id: string
          worker_id: string
        }
        Update: {
          id?: string
          offered_at?: string
          pass_id?: string
          responded_at?: string | null
          state?: Database["public"]["Enums"]["offer_state"]
          tenant_id?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pass_offer_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "open_pass"
            referencedColumns: ["pass_id"]
          },
          {
            foreignKeyName: "pass_offer_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_offer_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_offer_tenant_matches_pass"
            columns: ["pass_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "pass_offer_tenant_matches_worker"
            columns: ["worker_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "pass_offer_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["worker_id"]
          },
          {
            foreignKeyName: "pass_offer_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_offer_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker_roster"
            referencedColumns: ["id"]
          },
        ]
      }
      personal_event: {
        Row: {
          all_day: boolean
          colour: string
          created_at: string
          description: string | null
          end_time: string | null
          event_date: string
          id: string
          owner_id: string
          reminder_minutes: number | null
          start_time: string | null
          tenant_id: string
          title: string
        }
        Insert: {
          all_day?: boolean
          colour?: string
          created_at?: string
          description?: string | null
          end_time?: string | null
          event_date: string
          id?: string
          owner_id: string
          reminder_minutes?: number | null
          start_time?: string | null
          tenant_id: string
          title: string
        }
        Update: {
          all_day?: boolean
          colour?: string
          created_at?: string
          description?: string | null
          end_time?: string | null
          event_date?: string
          id?: string
          owner_id?: string
          reminder_minutes?: number | null
          start_time?: string | null
          tenant_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "personal_event_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_tenant_matches_owner"
            columns: ["owner_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      personal_event_viewer: {
        Row: {
          account_id: string
          event_id: string
          tenant_id: string
        }
        Insert: {
          account_id: string
          event_id: string
          tenant_id: string
        }
        Update: {
          account_id?: string
          event_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "personal_event_viewer_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_viewer_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_viewer_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_viewer_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "personal_event"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_event_viewer_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pev_tenant_matches_account"
            columns: ["account_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "pev_tenant_matches_event"
            columns: ["event_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "personal_event"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      profile: {
        Row: {
          account_id: string
          adress: string | null
          anhorig_namn: string | null
          anhorig_telefon: string | null
          avatar_path: string | null
          bankgiro: string | null
          clearingnummer: string | null
          f_skatt: boolean
          fakturaadress: string | null
          foretag_postnummer: string | null
          foretag_stad: string | null
          foretagsnamn: string | null
          har_foretag: boolean
          kontonummer: string | null
          lan: string | null
          momsreg: string | null
          organisationsnummer: string | null
          postnummer: string | null
          stad: string | null
          telefon: string | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          adress?: string | null
          anhorig_namn?: string | null
          anhorig_telefon?: string | null
          avatar_path?: string | null
          bankgiro?: string | null
          clearingnummer?: string | null
          f_skatt?: boolean
          fakturaadress?: string | null
          foretag_postnummer?: string | null
          foretag_stad?: string | null
          foretagsnamn?: string | null
          har_foretag?: boolean
          kontonummer?: string | null
          lan?: string | null
          momsreg?: string | null
          organisationsnummer?: string | null
          postnummer?: string | null
          stad?: string | null
          telefon?: string | null
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          adress?: string | null
          anhorig_namn?: string | null
          anhorig_telefon?: string | null
          avatar_path?: string | null
          bankgiro?: string | null
          clearingnummer?: string | null
          f_skatt?: boolean
          fakturaadress?: string | null
          foretag_postnummer?: string | null
          foretag_stad?: string | null
          foretagsnamn?: string | null
          har_foretag?: boolean
          kontonummer?: string | null
          lan?: string | null
          momsreg?: string | null
          organisationsnummer?: string | null
          postnummer?: string | null
          stad?: string | null
          telefon?: string | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profile_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_tenant_matches_account"
            columns: ["account_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "profile_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
        ]
      }
      project: {
        Row: {
          bestallare_address: string
          bestallare_bolag: string
          bestallare_orgnr: string
          created_at: string
          created_by: string | null
          deactivated_at: string | null
          deleted_at: string | null
          id: string
          name: string
          services: string | null
          site_address: string
          start_date: string
          tenant_id: string
        }
        Insert: {
          bestallare_address: string
          bestallare_bolag: string
          bestallare_orgnr: string
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          deleted_at?: string | null
          id?: string
          name: string
          services?: string | null
          site_address: string
          start_date: string
          tenant_id?: string
        }
        Update: {
          bestallare_address?: string
          bestallare_bolag?: string
          bestallare_orgnr?: string
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          deleted_at?: string | null
          id?: string
          name?: string
          services?: string | null
          site_address?: string
          start_date?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
        ]
      }
      project_day: {
        Row: {
          ansvarig_worker_id: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          confirmed_via:
            | Database["public"]["Enums"]["confirmation_source"]
            | null
          created_at: string
          flagged_as: Database["public"]["Enums"]["confirmation_source"] | null
          project_id: string
          rejected_at: string | null
          rejected_by: string | null
          rejection_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          stage: Database["public"]["Enums"]["day_stage"] | null
          tenant_id: string
          vad_vi_gjorde: string | null
          work_date: string
        }
        Insert: {
          ansvarig_worker_id?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          confirmed_via?:
            | Database["public"]["Enums"]["confirmation_source"]
            | null
          created_at?: string
          flagged_as?: Database["public"]["Enums"]["confirmation_source"] | null
          project_id: string
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          stage?: Database["public"]["Enums"]["day_stage"] | null
          tenant_id: string
          vad_vi_gjorde?: string | null
          work_date: string
        }
        Update: {
          ansvarig_worker_id?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          confirmed_via?:
            | Database["public"]["Enums"]["confirmation_source"]
            | null
          created_at?: string
          flagged_as?: Database["public"]["Enums"]["confirmation_source"] | null
          project_id?: string
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          stage?: Database["public"]["Enums"]["day_stage"] | null
          tenant_id?: string
          vad_vi_gjorde?: string | null
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_day_ansvarig_worker_id_fkey"
            columns: ["ansvarig_worker_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["worker_id"]
          },
          {
            foreignKeyName: "project_day_ansvarig_worker_id_fkey"
            columns: ["ansvarig_worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_ansvarig_worker_id_fkey"
            columns: ["ansvarig_worker_id"]
            isOneToOne: false
            referencedRelation: "worker_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
          {
            foreignKeyName: "project_day_rejected_by_fkey"
            columns: ["rejected_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_rejected_by_fkey"
            columns: ["rejected_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_rejected_by_fkey"
            columns: ["rejected_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_tenant_matches_project"
            columns: ["project_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      project_leader: {
        Row: {
          account_id: string
          assigned_at: string
          project_id: string
          tenant_id: string
        }
        Insert: {
          account_id: string
          assigned_at?: string
          project_id: string
          tenant_id: string
        }
        Update: {
          account_id?: string
          assigned_at?: string
          project_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_leader_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_leader_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_leader_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_leader_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_leader_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
          {
            foreignKeyName: "project_leader_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_leader_tenant_matches_account"
            columns: ["account_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "project_leader_tenant_matches_project"
            columns: ["project_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      push_token: {
        Row: {
          account_id: string
          platform: string
          tenant_id: string
          token: string
          updated_at: string
        }
        Insert: {
          account_id: string
          platform: string
          tenant_id: string
          token: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          platform?: string
          tenant_id?: string
          token?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_token_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_token_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_token_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_token_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_token_tenant_matches_account"
            columns: ["account_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      stamp_event: {
        Row: {
          at: string
          id: number
          kind: Database["public"]["Enums"]["stamp_kind"]
          stamped_by: string | null
          tenant_id: string
          tilldelning_id: string
        }
        Insert: {
          at?: string
          id?: never
          kind: Database["public"]["Enums"]["stamp_kind"]
          stamped_by?: string | null
          tenant_id: string
          tilldelning_id: string
        }
        Update: {
          at?: string
          id?: never
          kind?: Database["public"]["Enums"]["stamp_kind"]
          stamped_by?: string | null
          tenant_id?: string
          tilldelning_id?: string
        }
        Relationships: []
      }
      tenant: {
        Row: {
          account_type: Database["public"]["Enums"]["tenant_account_type"]
          closed_at: string | null
          created_at: string
          expires_at: string | null
          id: string
          invoice_email: string | null
          name: string
          org_nr: string
        }
        Insert: {
          account_type: Database["public"]["Enums"]["tenant_account_type"]
          closed_at?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          invoice_email?: string | null
          name: string
          org_nr: string
        }
        Update: {
          account_type?: Database["public"]["Enums"]["tenant_account_type"]
          closed_at?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          invoice_email?: string | null
          name?: string
          org_nr?: string
        }
        Relationships: []
      }
      tenant_branding: {
        Row: {
          address: string | null
          bankgiro: string | null
          contact_name: string | null
          f_skatt: boolean
          logo_path: string | null
          momsreg_nr: string | null
          phone: string | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          address?: string | null
          bankgiro?: string | null
          contact_name?: string | null
          f_skatt?: boolean
          logo_path?: string | null
          momsreg_nr?: string | null
          phone?: string | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          address?: string | null
          bankgiro?: string | null
          contact_name?: string | null
          f_skatt?: boolean
          logo_path?: string | null
          momsreg_nr?: string | null
          phone?: string | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_branding_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
        ]
      }
      tilldelning: {
        Row: {
          cancelled_at: string | null
          clock_in: string | null
          clock_in_original: string | null
          clock_out: string | null
          clock_out_original: string | null
          confirmed_hours: number | null
          created_at: string
          id: string
          late: boolean
          own_end: string | null
          own_start: string | null
          pass_id: string
          project_id: string
          released_at: string | null
          released_by: string | null
          released_reason: Database["public"]["Enums"]["release_reason"] | null
          source: Database["public"]["Enums"]["assignment_source"]
          tenant_id: string
          work_date: string
          worker_id: string
        }
        Insert: {
          cancelled_at?: string | null
          clock_in?: string | null
          clock_in_original?: string | null
          clock_out?: string | null
          clock_out_original?: string | null
          confirmed_hours?: number | null
          created_at?: string
          id?: string
          late?: boolean
          own_end?: string | null
          own_start?: string | null
          pass_id: string
          project_id: string
          released_at?: string | null
          released_by?: string | null
          released_reason?: Database["public"]["Enums"]["release_reason"] | null
          source: Database["public"]["Enums"]["assignment_source"]
          tenant_id: string
          work_date: string
          worker_id: string
        }
        Update: {
          cancelled_at?: string | null
          clock_in?: string | null
          clock_in_original?: string | null
          clock_out?: string | null
          clock_out_original?: string | null
          confirmed_hours?: number | null
          created_at?: string
          id?: string
          late?: boolean
          own_end?: string | null
          own_start?: string | null
          pass_id?: string
          project_id?: string
          released_at?: string | null
          released_by?: string | null
          released_reason?: Database["public"]["Enums"]["release_reason"] | null
          source?: Database["public"]["Enums"]["assignment_source"]
          tenant_id?: string
          work_date?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tilldelning_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "open_pass"
            referencedColumns: ["pass_id"]
          },
          {
            foreignKeyName: "tilldelning_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tilldelning_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tilldelning_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
          {
            foreignKeyName: "tilldelning_released_by_fkey"
            columns: ["released_by"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tilldelning_released_by_fkey"
            columns: ["released_by"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tilldelning_released_by_fkey"
            columns: ["released_by"]
            isOneToOne: false
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tilldelning_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tilldelning_tenant_matches_pass"
            columns: ["pass_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "tilldelning_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "account_directory"
            referencedColumns: ["worker_id"]
          },
          {
            foreignKeyName: "tilldelning_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tilldelning_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker_roster"
            referencedColumns: ["id"]
          },
        ]
      }
      worker: {
        Row: {
          account_id: string
          avatar_url: string | null
          bank_number: string | null
          clearing_number: string | null
          created_at: string
          deleted_at: string | null
          email: string | null
          id: string
          late_marks: number
          name: string
          personnummer: string | null
          phone: string | null
          tenant_id: string
        }
        Insert: {
          account_id: string
          avatar_url?: string | null
          bank_number?: string | null
          clearing_number?: string | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          id?: string
          late_marks?: number
          name: string
          personnummer?: string | null
          phone?: string | null
          tenant_id: string
        }
        Update: {
          account_id?: string
          avatar_url?: string | null
          bank_number?: string | null
          clearing_number?: string | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          id?: string
          late_marks?: number
          name?: string
          personnummer?: string | null
          phone?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "worker_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "account"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "worker_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "account_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "worker_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "arbetsledare_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "worker_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "worker_tenant_matches_account"
            columns: ["account_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "account"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
    }
    Views: {
      account_directory: {
        Row: {
          active: boolean | null
          avatar_path: string | null
          email: string | null
          has_seen_tour: boolean | null
          id: string | null
          name: string | null
          role: Database["public"]["Enums"]["app_role"] | null
          worker_id: string | null
        }
        Relationships: []
      }
      arbetsledare_roster: {
        Row: {
          id: string | null
          name: string | null
        }
        Relationships: []
      }
      cancelled_day: {
        Row: {
          cancelled_at: string | null
          cancelled_passes: number | null
          project_id: string | null
          project_name: string | null
          work_date: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pass_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
        ]
      }
      day_history: {
        Row: {
          confirmed_at: string | null
          confirmed_by_name: string | null
          confirmed_via:
            | Database["public"]["Enums"]["confirmation_source"]
            | null
          filed: boolean | null
          project_id: string | null
          project_name: string | null
          rejected_at: string | null
          rejection_note: string | null
          reviewed_at: string | null
          reviewed_by_name: string | null
          stage: Database["public"]["Enums"]["day_stage"] | null
          vad_vi_gjorde: string | null
          work_date: string | null
        }
        Relationships: [
          {
            foreignKeyName: "project_day_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_day_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
        ]
      }
      hour_log: {
        Row: {
          break_minutes: number | null
          company: string | null
          end_time: string | null
          filed: boolean | null
          hours: number | null
          id: string | null
          project_id: string | null
          project_name: string | null
          stage: Database["public"]["Enums"]["day_stage"] | null
          start_time: string | null
          work_date: string | null
          worker_id: string | null
          worker_name: string | null
        }
        Relationships: []
      }
      my_notification: {
        Row: {
          created_at: string | null
          id: string | null
          kind: Database["public"]["Enums"]["notification_kind"] | null
          payload: Json | null
          project_name: string | null
          read_at: string | null
          work_date: string | null
        }
        Relationships: []
      }
      my_offer: {
        Row: {
          end_time: string | null
          pass_id: string | null
          planned_hours: number | null
          project_name: string | null
          site_address: string | null
          start_time: string | null
          work_date: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pass_offer_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "open_pass"
            referencedColumns: ["pass_id"]
          },
          {
            foreignKeyName: "pass_offer_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id"]
          },
        ]
      }
      my_shift: {
        Row: {
          cancelled_at: string | null
          clock_in: string | null
          clock_out: string | null
          confirmed_hours: number | null
          day_confirmed: boolean | null
          end_time: string | null
          filed: boolean | null
          id: string | null
          lunch_since: string | null
          pass_id: string | null
          planned_hours: number | null
          project_id: string | null
          project_name: string | null
          site_address: string | null
          start_time: string | null
          work_date: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pass_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pass_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "project_hours"
            referencedColumns: ["project_id"]
          },
          {
            foreignKeyName: "tilldelning_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "open_pass"
            referencedColumns: ["pass_id"]
          },
          {
            foreignKeyName: "tilldelning_pass_id_fkey"
            columns: ["pass_id"]
            isOneToOne: false
            referencedRelation: "pass"
            referencedColumns: ["id"]
          },
        ]
      }
      open_pass: {
        Row: {
          end_time: string | null
          headcount: number | null
          pass_id: string | null
          planned_hours: number | null
          project_name: string | null
          site_address: string | null
          slots_open: number | null
          start_time: string | null
          work_date: string | null
        }
        Relationships: []
      }
      project_hours: {
        Row: {
          hours: number | null
          name: string | null
          project_id: string | null
          site_address: string | null
          start_date: string | null
        }
        Relationships: []
      }
      removed_account: {
        Row: {
          bankgiro: string | null
          clearingnummer: string | null
          deleted_at: string | null
          f_skatt: boolean | null
          foretagsnamn: string | null
          id: string | null
          kontonummer: string | null
          momsreg: string | null
          name: string | null
          organisationsnummer: string | null
          pay_details: boolean | null
          personnummer: string | null
          role: Database["public"]["Enums"]["app_role"] | null
          worker_id: string | null
        }
        Relationships: []
      }
      worker_name: {
        Row: {
          id: string | null
          name: string | null
        }
        Relationships: []
      }
      worker_roster: {
        Row: {
          id: string | null
          late_marks: number | null
          name: string | null
          role: Database["public"]["Enums"]["app_role"] | null
        }
        Relationships: []
      }
    }
    Functions: {
      accept_offer: { Args: { p_pass: string }; Returns: string }
      admin_assign_leader: {
        Args: { p_pass: string; p_worker: string }
        Returns: undefined
      }
      admin_release_leader: {
        Args: { p_tilldelning: string }
        Returns: undefined
      }
      mark_tour_seen: { Args: never; Returns: undefined }
      transfer_confirmation: { Args: { p_pass: string; p_to_worker: string }; Returns: undefined }
      acting_tenant: {
        Args: never
        Returns: {
          entered_at: string
          tenant_id: string
          tenant_name: string
        }[]
      }
      analytics_screen_times: {
        Args: { p_from: string; p_tenant?: string; p_to: string }
        Returns: {
          avg_ms: number
          median_ms: number
          p90_ms: number
          role: Database["public"]["Enums"]["app_role"]
          screen: string
          taps: number
          visits: number
        }[]
      }
      analytics_taps: {
        Args: {
          p_from: string
          p_role: Database["public"]["Enums"]["app_role"]
          p_screen: string
          p_tenant?: string
          p_to: string
        }
        Returns: {
          taps: number
          x_bin: number
          y_bin: number
        }[]
      }
      approve_day: {
        Args: {
          p_project: string
          p_rows?: Json
          p_text?: string
          p_work_date: string
        }
        Returns: undefined
      }
      assign_snabb: {
        Args: { p_pass: string; p_worker: string }
        Returns: string
      }
      avboka_pass: { Args: { p_tilldelning: string }; Returns: Json }
      batch_shortfall: {
        Args: { p_dates: string[]; p_slots_per_day: number }
        Returns: {
          available: number
          short: number
          slots: number
          work_date: string
        }[]
      }
      bristsurvey_gaps: {
        Args: { p_from: string; p_project: string; p_to: string }
        Returns: Json
      }
      cancel_shift: { Args: { p_tilldelning: string }; Returns: undefined }
      clear_pay_details: { Args: { p_account: string }; Returns: undefined }
      clock_in: { Args: { p_tilldelning: string }; Returns: string }
      clock_out: { Args: { p_tilldelning: string }; Returns: string }
      uncancel_shift: { Args: { p_tilldelning: string }; Returns: undefined }
      close_pass: {
        Args: { p_hours: number; p_pass: string }
        Returns: undefined
      }
      complete_bristsurvey: {
        Args: { p_project: string; p_text: string; p_work_date: string }
        Returns: undefined
      }
      confirm_day: {
        Args: {
          p_date: string
          p_project: string
          p_rows: Json
          p_vad_vi_gjorde: string
        }
        Returns: undefined
      }
      confirm_flagged_day: {
        Args: {
          p_project: string
          p_rows?: Json
          p_text: string
          p_work_date: string
        }
        Returns: undefined
      }
      create_snabb_pass: {
        Args: {
          p_date: string
          p_direkt?: boolean
          p_end: string
          p_hours: number
          p_ledare?: Json
          p_project: string
          p_start: string
          p_text?: string
          p_worker: string
        }
        Returns: string
      }
      decline_offer: { Args: { p_pass: string }; Returns: undefined }
      delete_account: { Args: { p_account: string }; Returns: string }
      delete_my_account: { Args: { p_close?: boolean }; Returns: string }
      delete_pass: { Args: { p_pass: string }; Returns: undefined }
      delete_project: {
        Args: { p_cancel_future?: boolean; p_project: string }
        Returns: undefined
      }
      enter_tenant: { Args: { p_tenant: string }; Returns: undefined }
      exit_tenant: { Args: never; Returns: undefined }
      fill_passes: {
        Args: { p_batch: string }
        Returns: {
          filled: number
          filled_pass: string
          for_date: string
          offered: number
          slots: number
        }[]
      }
      forget_push_token: { Args: { p_token: string }; Returns: undefined }
      forval_coverage: {
        Args: { p_dates: string[] }
        Returns: {
          available: number
          work_date: string
        }[]
      }
      hand_over_and_delete_me: {
        Args: { p_new_admin: string }
        Returns: undefined
      }
      handover_candidates: {
        Args: never
        Returns: {
          id: string
          name: string
          role: Database["public"]["Enums"]["app_role"]
        }[]
      }
      leader_replacement_options: {
        Args: { p_tilldelning: string }
        Returns: Json
      }
      leave_day_unsupervised: {
        Args: { p_tilldelning: string }
        Returns: undefined
      }
      make_worker_ansvarig: {
        Args: { p_tilldelning: string; p_worker: string }
        Returns: undefined
      }
      may_delete_account: {
        Args: { p_account: string; p_close?: boolean; p_new_admin?: string }
        Returns: undefined
      }
      my_account_deletion: {
        Args: never
        Returns: {
          alone: boolean
          company: string
          last_admin: boolean
        }[]
      }
      note_pin_attempt: { Args: { p_ip: string }; Returns: string }
      mark_notifications_read: {
        Args: { p_ids?: string[] }
        Returns: number
      }
      place_replacement: {
        Args: { p_pass: string; p_worker: string }
        Returns: undefined
      }
      project_delete_impact: {
        Args: { p_project: string }
        Returns: {
          passes: number
          people: number
          running: boolean
        }[]
      }
      register_push_token: {
        Args: { p_platform: string; p_token: string }
        Returns: undefined
      }
      reject_day: {
        Args: { p_note: string; p_project: string; p_work_date: string }
        Returns: undefined
      }
      release_assignment: {
        Args: {
          p_reason?: Database["public"]["Enums"]["release_reason"]
          p_tilldelning: string
        }
        Returns: {
          filled: number
          offered: number
          reopened: boolean
        }[]
      }
      reopen_tenant: {
        Args: { p_email: string; p_name: string; p_password: string; p_tenant: string }
        Returns: string
      }
      replace_leader: {
        Args: { p_tilldelning: string; p_worker: string }
        Returns: undefined
      }
      retention_status: {
        Args: never
        Returns: {
          last_error: string
          last_run: string
        }[]
      }
      set_company_end: {
        Args: { p_last_day: string; p_tenant: string }
        Returns: undefined
      }
      swap_leaders: { Args: { p_a: string; p_b: string }; Returns: undefined }
      swap_partners: { Args: { p_tilldelning: string }; Returns: Json }
      stamp: {
        Args: {
          p_kind: Database["public"]["Enums"]["stamp_kind"]
          p_tilldelning: string
        }
        Returns: string
      }
      tenant_status: {
        Args: never
        Returns: {
          account_type: Database["public"]["Enums"]["tenant_account_type"]
          closed: boolean
          expired: boolean
          expires_at: string
          name: string
          tenant_id: string
        }[]
      }
      update_account: {
        Args: { p_account: string; p_email: string; p_name: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "admin" | "arbetsledare" | "arbetare"
      assignment_source:
        | "handplockad"
        | "forval"
        | "oppen"
        | "manuell"
        | "snabb"
        | "ledare"
      confirmation_source:
        | "leader"
        | "bristsurvey"
        | "worker_ansvarig"
        | "ingen_ledare"
        | "snabb"
      day_stage: "leader_confirmed" | "admin_confirmed"
      notification_kind:
        | "shift_deleted"
        | "shift_offered"
        | "day_unconfirmed"
        | "day_flagged"
        | "leader_replaced"
        | "pass_closed"
        | "snabb_review"
        | "day_admin_confirmed"
        | "day_approved"
        | "day_awaiting_review"
        | "account_deletion_requested"
        | "account_deleted"
        | "login_changed"
      offer_state: "offered" | "accepted" | "declined" | "withdrawn"
      release_reason:
        | "removed_by_leader"
        | "replaced_by_snabb"
        | "shift_deleted"
        | "absent_at_confirmation"
        | "account_paused"
        | "no_workers_left"
        | "closed_early"
      review_action: "approved" | "rejected"
      stamp_kind: "in" | "lunch_start" | "lunch_end" | "out"
      tenant_account_type: "demo" | "sold" | "gift" | "owner"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "arbetsledare", "arbetare"],
      assignment_source: [
        "handplockad",
        "forval",
        "oppen",
        "manuell",
        "snabb",
        "ledare",
      ],
      confirmation_source: [
        "leader",
        "bristsurvey",
        "worker_ansvarig",
        "ingen_ledare",
        "snabb",
      ],
      day_stage: ["leader_confirmed", "admin_confirmed"],
      notification_kind: [
        "shift_deleted",
        "shift_offered",
        "day_unconfirmed",
        "day_flagged",
        "leader_replaced",
        "pass_closed",
        "snabb_review",
        "day_admin_confirmed",
        "day_approved",
        "day_awaiting_review",
        "account_deletion_requested",
        "account_deleted",
        "login_changed",
      ],
      offer_state: ["offered", "accepted", "declined", "withdrawn"],
      release_reason: [
        "removed_by_leader",
        "replaced_by_snabb",
        "shift_deleted",
        "absent_at_confirmation",
        "account_paused",
        "no_workers_left",
        "closed_early",
      ],
      review_action: ["approved", "rejected"],
      stamp_kind: ["in", "lunch_start", "lunch_end", "out"],
      tenant_account_type: ["demo", "sold", "gift", "owner"],
    },
  },
} as const

