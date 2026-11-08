// Schema-matched Supabase Database types. Keep in sync with schema.sql,
// profile.sql, gamification.sql, and community.sql until deployment allows
// regeneration with the Supabase CLI.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

// TEXT CHECK constraints are narrowed here for safer client writes.
export type ProfileRole = 'admin' | 'generator' | 'member';
export type StudyLanguage = 'id' | 'en';
export type ThemeId = 'kertas' | 'malam' | 'sinyal' | 'taman' | 'sorak' | 'kopi';
export type MaterialSubject =
  | 'math'
  | 'programming'
  | 'cybersecurity'
  | 'webdev'
  | 'other';
export type MaterialType =
  | 'pdf'
  | 'docx'
  | 'ppt'
  | 'pptx'
  | 'txt'
  | 'md'
  | 'link'
  | 'image';
export type MaterialStatus = 'uploaded' | 'processing' | 'ready' | 'failed';
export type ItemType = 'flashcard' | 'mcq' | 'math_explanation' | 'code_explanation';
export type ProvenanceLabel = 'from_source' | 'inferred';
export type ItemStatus = 'pending' | 'approved' | 'flagged' | 'rejected';
export type ItemDifficulty = 'recall' | 'apply' | 'trap';

export type GamificationSnapshot = {
  week_start: string;
  weekly_reviews: number;
  weekly_cards_reviewed: number;
  weekly_xp: number;
  review_days: string[];
  total_reviews: number;
  longest_streak: number;
  subject_mastery: Partial<Record<MaterialSubject, number>>;
  badges: string[];
};

export type ReviewReward = {
  review: Tables<'review_state'>;
  xp: number;
  streak: number;
  xp_awarded: number;
  new_badges: string[];
};

export type AdminUser = {
  id: string;
  display_name: string;
  email: string;
  role: ProfileRole;
  daily_cap: number;
  xp: number;
  streak: number;
  total_count: number;
};

export type AdminUsageUser = {
  user_id: string;
  display_name: string;
  email: string;
  role: ProfileRole;
  daily_cap: number;
  count: number;
  input_tokens: number;
  output_tokens: number;
  edge_counters: Json;
};

export type AdminUsageSnapshot = {
  date: string;
  total_users: number;
  total_count: number;
  input_tokens: number;
  output_tokens: number;
  users: AdminUsageUser[];
};

export type AdminFlaggedItem = Tables<'items'> & {
  material_title: string;
  material_filename: string;
  total_count: number;
};

// Community notes + public profiles (community.sql).

export type CommunityStatus = 'published' | 'withdrawn' | 'removed';
export type BorderStyle = 'none' | 'brass' | 'silver' | 'gold' | 'emerald' | 'legend';
export type BannerKind = 'gradient' | 'image';
export type BannerGradient =
  | 'dawn'
  | 'forest'
  | 'ocean'
  | 'dusk'
  | 'aurora'
  | 'ember'
  | 'lilac'
  | 'mono';

// Row of list_community_notes: shelf entry with a body excerpt and the page
// total from count(*) over ().
export type CommunityNoteSummary = {
  id: string;
  title: string;
  subject: MaterialSubject;
  week_start: string;
  week_number: number | null;
  semester: string | null;
  tags: string[];
  published_at: string;
  used_in_generation: number;
  author_id: string;
  author_name: string | null;
  author_avatar: string | null;
  excerpt: string;
  total_count: number;
};

// Row of get_community_note: full body instead of the excerpt.
export type CommunityNoteFull = {
  id: string;
  title: string;
  subject: MaterialSubject;
  week_start: string;
  week_number: number | null;
  semester: string | null;
  tags: string[];
  published_at: string;
  used_in_generation: number;
  author_id: string;
  author_name: string | null;
  author_avatar: string | null;
  body: string;
};

// Row of create/publish_community_note: the fresh registry snapshot plus the
// server-computed reward, mirroring record_review's ReviewReward.
export type CommunityPublishResult = {
  snapshot: Tables<'community_notes'>;
  xp_awarded: number;
  new_badges: string[];
};

// Row of compile_community_notes; awarded covers per-author XP (+30 first use).
export type CommunityCompileResult = {
  material_id: string;
  material_title: string;
  subject: MaterialSubject;
  chunk_count: number;
  awarded: Json;
};

// Row of get_public_profile_notes.
export type CommunityProfileNote = {
  id: string;
  title: string;
  subject: MaterialSubject;
  week_start: string;
  tags: string[];
  published_at: string;
  excerpt: string;
  total_count: number;
};

// get_public_profile returns jsonb: either `{ ghosted: true }` alone (missing
// and ghosted profiles are indistinguishable on purpose) or the full record.
export type PublicProfile = {
  ghosted: boolean;
  id?: string;
  display_name?: string | null;
  avatar_url?: string | null;
  bio?: string | null;
  border_style?: BorderStyle;
  banner_kind?: BannerKind;
  banner_gradient?: BannerGradient;
  banner_image_url?: string | null;
  theme?: ThemeId | null;
  created_at?: string;
  xp?: number;
  level?: number;
  rank_index?: number;
  longest_streak?: number;
  streak_active?: boolean;
  streak?: number;
  weekly_xp?: number;
  total_reviews?: number;
  subject_mastery?: Partial<Record<MaterialSubject, number>>;
  badges?: string[];
  published_note_count?: number;
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          role: ProfileRole;
          xp: number;
          streak: number;
          longest_streak: number;
          last_activity: string | null;
          ghost_mode: boolean;
          lang: StudyLanguage;
          daily_cap: number;
          display_name: string | null;
          avatar_url: string | null;
          learner_code: string | null;
          theme: ThemeId | null;
          dark_mode: boolean;
          theme_selected_at: string | null;
          bio: string | null;
          border_style: BorderStyle;
          banner_kind: BannerKind;
          banner_gradient: BannerGradient;
          banner_image_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          role?: ProfileRole;
          xp?: number;
          streak?: number;
          longest_streak?: number;
          last_activity?: string | null;
          ghost_mode?: boolean;
          lang?: StudyLanguage;
          daily_cap?: number;
          display_name?: string | null;
          avatar_url?: string | null;
          learner_code?: string | null;
          theme?: ThemeId | null;
          dark_mode?: boolean;
          theme_selected_at?: string | null;
          bio?: string | null;
          border_style?: BorderStyle;
          banner_kind?: BannerKind;
          banner_gradient?: BannerGradient;
          banner_image_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          role?: ProfileRole;
          xp?: number;
          streak?: number;
          longest_streak?: number;
          last_activity?: string | null;
          ghost_mode?: boolean;
          lang?: StudyLanguage;
          daily_cap?: number;
          display_name?: string | null;
          avatar_url?: string | null;
          learner_code?: string | null;
          theme?: ThemeId | null;
          dark_mode?: boolean;
          theme_selected_at?: string | null;
          bio?: string | null;
          border_style?: BorderStyle;
          banner_kind?: BannerKind;
          banner_gradient?: BannerGradient;
          banner_image_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_id_fkey';
            columns: ['id'];
            isOneToOne: true;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      materials: {
        Row: {
          id: string;
          user_id: string;
          filename: string;
          title: string;
          subject: MaterialSubject;
          type: MaterialType;
          pages: number;
          opened: string | null;
          excerpt: string | null;
          extracted_text: string | null;
          metadata: Json;
          status: MaterialStatus;
          is_shared: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          filename: string;
          title: string;
          subject?: MaterialSubject;
          type: MaterialType;
          pages?: number;
          opened?: string | null;
          excerpt?: string | null;
          extracted_text?: string | null;
          metadata?: Json;
          status?: MaterialStatus;
          is_shared?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          filename?: string;
          title?: string;
          subject?: MaterialSubject;
          type?: MaterialType;
          pages?: number;
          opened?: string | null;
          excerpt?: string | null;
          extracted_text?: string | null;
          metadata?: Json;
          status?: MaterialStatus;
          is_shared?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'materials_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      chunks: {
        Row: {
          id: string;
          material_id: string;
          page_number: number | null;
          content: string;
          // pgvector is serialized by PostgREST as a string, e.g. '[0.1,0.2]'.
          embedding: string | null;
          provenance: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          material_id: string;
          page_number?: number | null;
          content: string;
          embedding?: string | null;
          provenance?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          material_id?: string;
          page_number?: number | null;
          content?: string;
          embedding?: string | null;
          provenance?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'chunks_material_id_fkey';
            columns: ['material_id'];
            isOneToOne: false;
            referencedRelation: 'materials';
            referencedColumns: ['id'];
          },
        ];
      };
      items: {
        Row: {
          id: string;
          material_id: string;
          type: ItemType;
          question: string;
          answer: string;
          language: StudyLanguage;
          provenance_label: ProvenanceLabel;
          status: ItemStatus;
          source_page: number | null;
          subject: MaterialSubject;
          difficulty: ItemDifficulty;
          qa: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          material_id: string;
          type: ItemType;
          question: string;
          answer: string;
          language?: StudyLanguage;
          provenance_label: ProvenanceLabel;
          status?: ItemStatus;
          source_page?: number | null;
          subject?: MaterialSubject;
          difficulty?: ItemDifficulty;
          qa?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          material_id?: string;
          type?: ItemType;
          question?: string;
          answer?: string;
          language?: StudyLanguage;
          provenance_label?: ProvenanceLabel;
          status?: ItemStatus;
          source_page?: number | null;
          subject?: MaterialSubject;
          difficulty?: ItemDifficulty;
          qa?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'items_material_id_fkey';
            columns: ['material_id'];
            isOneToOne: false;
            referencedRelation: 'materials';
            referencedColumns: ['id'];
          },
        ];
      };
      item_feedback: {
        Row: {
          id: string;
          item_id: string;
          user_id: string;
          helpful: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          item_id: string;
          user_id: string;
          helpful: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          item_id?: string;
          user_id?: string;
          helpful?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'item_feedback_item_id_fkey';
            columns: ['item_id'];
            isOneToOne: false;
            referencedRelation: 'items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'item_feedback_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      clarifications: {
        Row: {
          id: string;
          user_id: string;
          note_id: string | null;
          passage: string;
          question: string;
          answer: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          note_id?: string | null;
          passage: string;
          question: string;
          answer?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          note_id?: string | null;
          passage?: string;
          question?: string;
          answer?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'clarifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'clarifications_note_id_fkey';
            columns: ['note_id'];
            isOneToOne: false;
            referencedRelation: 'notes';
            referencedColumns: ['id'];
          },
        ];
      };
      notes: {
        Row: {
          id: string;
          user_id: string;
          exam_id: string | null;
          title: string;
          content: string;
          subject: MaterialSubject;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          exam_id?: string | null;
          title: string;
          content?: string;
          subject?: MaterialSubject;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          exam_id?: string | null;
          title?: string;
          content?: string;
          subject?: MaterialSubject;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notes_exam_id_fkey';
            columns: ['exam_id'];
            isOneToOne: false;
            referencedRelation: 'exams';
            referencedColumns: ['id'];
          },
        ];
      };
      note_sections: {
        Row: {
          id: string;
          note_id: string;
          title: string;
          content: string;
          order_index: number;
        };
        Insert: {
          id?: string;
          note_id: string;
          title: string;
          content?: string;
          order_index?: number;
        };
        Update: {
          id?: string;
          note_id?: string;
          title?: string;
          content?: string;
          order_index?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'note_sections_note_id_fkey';
            columns: ['note_id'];
            isOneToOne: false;
            referencedRelation: 'notes';
            referencedColumns: ['id'];
          },
        ];
      };
      note_attachments: {
        Row: {
          id: string;
          note_id: string;
          user_id: string;
          storage_path: string;
          filename: string;
          mime_type: string;
          byte_size: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          note_id: string;
          user_id: string;
          storage_path: string;
          filename: string;
          mime_type: string;
          byte_size: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          note_id?: string;
          user_id?: string;
          storage_path?: string;
          filename?: string;
          mime_type?: string;
          byte_size?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'note_attachments_note_owner_fkey';
            columns: ['note_id', 'user_id'];
            isOneToOne: false;
            referencedRelation: 'notes';
            referencedColumns: ['id', 'user_id'];
          },
          {
            foreignKeyName: 'note_attachments_user_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      community_note_attachments: {
        Row: {
          id: string;
          community_note_id: string;
          storage_path: string;
          filename: string;
          mime_type: string;
          byte_size: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          community_note_id: string;
          storage_path: string;
          filename: string;
          mime_type: string;
          byte_size: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          community_note_id?: string;
          storage_path?: string;
          filename?: string;
          mime_type?: string;
          byte_size?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'community_note_attachments_community_note_id_fkey';
            columns: ['community_note_id'];
            isOneToOne: false;
            referencedRelation: 'community_notes';
            referencedColumns: ['id'];
          },
        ];
      };
      exams: {
        Row: {
          id: string;
          user_id: string;
          subject: MaterialSubject;
          date: string;
          language: StudyLanguage;
          coverage: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          subject: MaterialSubject;
          date: string;
          language?: StudyLanguage;
          coverage?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          subject?: MaterialSubject;
          date?: string;
          language?: StudyLanguage;
          coverage?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'exams_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      review_state: {
        Row: {
          id: string;
          user_id: string;
          item_id: string;
          interval: number;
          ease: number;
          due: string;
          repetitions: number;
          last_reviewed: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          item_id: string;
          interval?: number;
          ease?: number;
          due?: string;
          repetitions?: number;
          last_reviewed?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          item_id?: string;
          interval?: number;
          ease?: number;
          due?: string;
          repetitions?: number;
          last_reviewed?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'review_state_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'review_state_item_id_fkey';
            columns: ['item_id'];
            isOneToOne: false;
            referencedRelation: 'items';
            referencedColumns: ['id'];
          },
        ];
      };
      review_events: {
        Row: {
          id: string;
          user_id: string;
          item_id: string;
          activity_date: string;
          reviewed_at: string;
          item_type: ItemType;
          subject: MaterialSubject;
          difficulty: ItemDifficulty;
          rating: 'again' | 'okay' | 'easy';
          xp: number;
          mastered: boolean;
        };
        Insert: {
          id?: string;
          user_id: string;
          item_id: string;
          activity_date: string;
          reviewed_at?: string;
          item_type: ItemType;
          subject: MaterialSubject;
          difficulty: ItemDifficulty;
          rating: 'again' | 'okay' | 'easy';
          xp: number;
          mastered?: boolean;
        };
        Update: {
          id?: string;
          user_id?: string;
          item_id?: string;
          activity_date?: string;
          reviewed_at?: string;
          item_type?: ItemType;
          subject?: MaterialSubject;
          difficulty?: ItemDifficulty;
          rating?: 'again' | 'okay' | 'easy';
          xp?: number;
          mastered?: boolean;
        };
        Relationships: [{
          foreignKeyName: 'review_events_user_id_fkey';
          columns: ['user_id'];
          isOneToOne: false;
          referencedRelation: 'profiles';
          referencedColumns: ['id'];
        }];
      };
      profile_badges: {
        Row: { user_id: string; badge_id: string; earned_at: string };
        Insert: { user_id: string; badge_id: string; earned_at?: string };
        Update: { user_id?: string; badge_id?: string; earned_at?: string };
        Relationships: [{
          foreignKeyName: 'profile_badges_user_id_fkey';
          columns: ['user_id'];
          isOneToOne: false;
          referencedRelation: 'profiles';
          referencedColumns: ['id'];
        }];
      };
      generation_settings: {
        Row: {
          id: boolean;
          global_daily_cap: number;
          updated_by: string | null;
          updated_at: string;
        };
        Insert: {
          id?: boolean;
          global_daily_cap?: number;
          updated_by?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: boolean;
          global_daily_cap?: number;
          updated_by?: string | null;
          updated_at?: string;
        };
        Relationships: [{
          foreignKeyName: 'generation_settings_updated_by_fkey';
          columns: ['updated_by'];
          isOneToOne: false;
          referencedRelation: 'profiles';
          referencedColumns: ['id'];
        }];
      };
      generation_usage: {
        Row: {
          id: string;
          user_id: string;
          date: string;
          count: number;
          edge_counters: Json;
          input_tokens: number;
          output_tokens: number;
        };
        Insert: {
          id?: string;
          user_id: string;
          date?: string;
          count?: number;
          edge_counters?: Json;
          input_tokens?: number;
          output_tokens?: number;
        };
        Update: {
          id?: string;
          user_id?: string;
          date?: string;
          count?: number;
          edge_counters?: Json;
          input_tokens?: number;
          output_tokens?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'generation_usage_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      invites: {
        Row: {
          id: string;
          email: string;
          invited_by: string;
          role: ProfileRole;
          accepted: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          email: string;
          invited_by: string;
          role?: ProfileRole;
          accepted?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          invited_by?: string;
          role?: ProfileRole;
          accepted?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'invites_invited_by_fkey';
            columns: ['invited_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      community_notes: {
        Row: {
          id: string;
          note_id: string;
          author_id: string;
          title: string;
          body: string;
          subject: MaterialSubject;
          week_start: string;
          week_number: number | null;
          semester: string | null;
          tags: string[];
          status: CommunityStatus;
          used_in_generation: number;
          published_at: string;
          updated_at: string;
          has_text: boolean;
        };
        Insert: {
          id?: string;
          note_id: string;
          author_id: string;
          title: string;
          body: string;
          subject?: MaterialSubject;
          week_start?: string;
          week_number?: number;
          semester?: string;
          tags?: string[];
          status?: CommunityStatus;
          used_in_generation?: number;
          published_at?: string;
          updated_at?: string;
          has_text?: boolean;
        };
        // All writes go through SECURITY DEFINER RPCs; direct table updates are
        // revoked for clients and exist here only for type completeness.
        Update: {
          id?: string;
          note_id?: string;
          author_id?: string;
          title?: string;
          body?: string;
          subject?: MaterialSubject;
          week_start?: string;
          week_number?: number;
          semester?: string;
          tags?: string[];
          status?: CommunityStatus;
          used_in_generation?: number;
          published_at?: string;
          updated_at?: string;
          has_text?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'community_notes_note_id_fkey';
            columns: ['note_id'];
            isOneToOne: true;
            referencedRelation: 'notes';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      leaderboard: {
        Row: {
          id: string | null;
          role: ProfileRole | null;
          xp: number | null;
          streak: number | null;
        };
        Relationships: [];
      };
      weekly_leaderboard: {
        Row: {
          id: string;
          week_start: string;
          subject: MaterialSubject | 'all';
          xp: number;
          weekly_xp: number;
          streak: number;
          cards_reviewed: number;
          reviews: number;
          ghost_mode: boolean;
          /** The learner code (8-char hex from the account id), never a real name. */
          display_name: string | null;
          /** Always null: the board never exposes avatar URLs. */
          avatar_url: string | null;
        };
        Relationships: [];
      };
    };
    // Phase 6 RPCs validate auth.uid()/admin role internally. Edge persistence
    // and usage RPCs remain service-role-only. See gamification.sql.
    Functions: {
      record_review: {
        Args: { p_item_id: string; p_rating: 'again' | 'okay' | 'easy' };
        Returns: ReviewReward;
      };
      get_gamification: {
        Args: Record<string, never>;
        Returns: GamificationSnapshot;
      };
      accept_invite: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      admin_list_users: {
        Args: { p_offset?: number; p_limit?: number; p_search?: string };
        Returns: AdminUser[];
      };
      admin_update_user: {
        Args: { p_user_id: string; p_role: ProfileRole; p_daily_cap: number };
        Returns: Profile;
      };
      admin_update_global_cap: {
        Args: { p_cap: number };
        Returns: Tables<'generation_settings'>;
      };
      admin_usage_dashboard: {
        Args: { p_date: string; p_offset?: number; p_limit?: number };
        Returns: AdminUsageSnapshot;
      };
      admin_flagged_items: {
        Args: { p_offset?: number; p_limit?: number };
        Returns: AdminFlaggedItem[];
      };
      admin_moderate_item: {
        Args: { p_item_id: string; p_approve: boolean };
        Returns: Tables<'items'>;
      };
      reserve_edge_usage: {
        Args: {
          p_user_id: string;
          p_kind: string;
          p_units: number;
          p_limit: number;
        };
        Returns: Json;
      };
      record_generation_tokens: {
        Args: {
          p_user_id: string;
          p_input_tokens: number;
          p_output_tokens: number;
        };
        Returns: undefined;
      };
      save_material_extraction: {
        Args: {
          p_user_id: string;
          p_material: Json;
          p_chunks: Json;
        };
        Returns: Json;
      };
      save_generated_items: {
        Args: {
          p_user_id: string;
          p_material_id: string;
          p_items: Json;
        };
        Returns: Json;
      };
      // --- Community notes + public profiles (community.sql) ---------------
      create_community_note: {
        Args: {
          p_title: string;
          p_content: string;
          p_subject: MaterialSubject;
          p_week_number?: number;
          p_semester?: string;
          p_tags?: string[];
        };
        Returns: CommunityPublishResult[];
      };
      publish_community_note: {
        Args: {
          p_note_id: string;
          p_subject: MaterialSubject;
          p_week_number?: number;
          p_semester?: string;
          p_tags?: string[];
        };
        Returns: CommunityPublishResult[];
      };
      unpublish_community_note: {
        Args: { p_note_id: string };
        Returns: { published: boolean }[];
      };
      admin_hide_community_note: {
        Args: { p_note_id: string };
        Returns: { hidden: boolean }[];
      };
      list_community_notes: {
        Args: {
          p_offset?: number;
          p_limit?: number;
          p_subject?: MaterialSubject | 'all';
          p_week_number?: number;
          p_semester?: string;
        };
        Returns: CommunityNoteSummary[];
      };
      list_community_weeks: {
        Args: Record<string, never>;
        Returns: { week_number: number; semester: string; note_count: number }[];
      };
      get_community_note: {
        Args: { p_id: string };
        Returns: CommunityNoteFull[];
      };
      compile_community_notes: {
        Args: { p_note_ids: string[]; p_title?: string };
        Returns: CommunityCompileResult[];
      };
      save_note: {
        Args: {
          p_id?: string;
          p_title: string;
          p_content?: string;
          p_subject?: MaterialSubject;
          p_publish?: boolean;
          p_week_number?: number;
          p_semester?: string;
          p_attachments?: Json[];
        };
        Returns: Json;
      };
      get_community_note_attachments: {
        Args: { p_id: string };
        Returns: {
          id: string;
          storage_path: string;
          filename: string;
          mime_type: string;
          byte_size: number;
        }[];
      };
      get_public_profile: {
        Args: { p_user_id: string };
        Returns: PublicProfile;
      };
      get_public_profile_notes: {
        Args: { p_user_id: string; p_offset?: number; p_limit?: number };
        Returns: CommunityProfileNote[];
      };
      update_profile_appearance: {
        Args: {
          p_border_style: BorderStyle | null;
          p_banner_kind: BannerKind | null;
          p_banner_gradient: BannerGradient | null;
          p_banner_image_url: string | null;
          p_bio: string | null;
        };
        Returns: {
          bio: string | null;
          border_style: BorderStyle;
          banner_kind: BannerKind;
          banner_gradient: BannerGradient;
          banner_image_url: string | null;
        }[];
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

type PublicSchema = Database['public'];

export type Tables<
  Name extends keyof (PublicSchema['Tables'] & PublicSchema['Views']),
> = (PublicSchema['Tables'] & PublicSchema['Views'])[Name] extends { Row: infer Row }
  ? Row
  : never;

export type TablesInsert<Name extends keyof PublicSchema['Tables']> =
  PublicSchema['Tables'][Name]['Insert'];

export type TablesUpdate<Name extends keyof PublicSchema['Tables']> =
  PublicSchema['Tables'][Name]['Update'];

export type Profile = Tables<'profiles'>;
export type CommunityNote = Tables<'community_notes'>;
export type NoteAttachment = Tables<'note_attachments'>;
export type CommunityNoteAttachment = Tables<'community_note_attachments'>;
