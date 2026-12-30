"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export type AuthUserState = {
  uid: string | null;
  email: string | null;
  ready: boolean;
};

export function useAuthUser(): AuthUserState {
  const [state, setState] = useState<AuthUserState>({
    uid: null,
    email: null,
    ready: false,
  });

  useEffect(() => {
    let active = true;
    const sb = supabaseBrowser();

    const apply = (user: { id?: string; email?: string | null } | null | undefined) => {
      if (!active) return;
      setState({
        uid: typeof user?.id === "string" && user.id ? user.id : null,
        email: typeof user?.email === "string" ? user.email : null,
        ready: true,
      });
    };

    void sb.auth
      .getSession()
      .then(({ data }) => apply(data.session?.user ?? null))
      .catch((error) => {
        console.warn("[Auth] Session lookup failed:", error);
        if (active) setState((prev) => ({ ...prev, ready: true }));
      });

    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      apply(session?.user ?? null);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return state;
}
