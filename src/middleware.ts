import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isPrivatePairEmail } from "./lib/privatePairConfig";

type CookieToSet = { name: string; value: string; options: CookieOptions };

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://wdyudlrwjbyqjyphzhhy.supabase.co";
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "sb_publishable_2ShG_cvX3ur6QoIhCaeq-g_kGLe-Mry";

export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  const sb = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list: CookieToSet[]) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });
  // Read the session from the cookie. getUser() calls Supabase on every tap and
  // is what made page changes feel slow. Data access is still protected by RLS.
  let userId: string | null = null;
  let userEmail: string | null = null;
  try {
    const { data } = await sb.auth.getSession();
    userId = data.session?.user?.id ?? null;
    userEmail = data.session?.user?.email ?? null;
  } catch {
    return res;
  }
  const pathname = req.nextUrl.pathname;
  if (!userId && !pathname.startsWith("/login")) return NextResponse.redirect(new URL("/login", req.url));
  if (userId && pathname.startsWith("/login")) return NextResponse.redirect(new URL("/", req.url));
  if (userId && (pathname === "/pair" || pathname.startsWith("/pair/")) && !isPrivatePairEmail(userEmail)) {
    return NextResponse.redirect(new URL("/", req.url));
  }
  return res;
}

export const config = {
  matcher: [
    // Bypass middleware for all static assets, PWA files, and icons so the
    // browser's unauthenticated manifest/icon fetch (required for the Chrome
    // "Install app" prompt) is never redirected to /login.
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.json|manifest-pair\\.json|sw\\.js|icon\\.svg|icon-192\\.png|icon-512\\.png|assets/|pet/|sounds/).*)",
  ],
};