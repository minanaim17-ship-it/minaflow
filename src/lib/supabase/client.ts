import { createBrowserClient } from "@supabase/ssr";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://wdyudlrwjbyqjyphzhhy.supabase.co";
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "sb_publishable_2ShG_cvX3ur6QoIhCaeq-g_kGLe-Mry";

export const supabaseBrowser = () =>
  createBrowserClient(supabaseUrl, supabaseAnonKey);
