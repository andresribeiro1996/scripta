import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { publicFetch } from "../api/client";
import { AuthStage } from "../auth/AuthStage";
import { EmptyState } from "../components/EmptyState";
import { BUTTON_PRIMARY } from "../components/page/buttonClasses";
import { consumeGoogleOAuthState } from "../auth/googleOAuthState";
import { useAuth } from "../auth/AuthContext";
import { afterSignIn } from "../auth/returnTo";
import { setSession } from "../auth/tokenStore";
import { useT } from "../i18n";

interface ExchangeResponse {
  user: { id: string; email: string; username: string | null; avatarId: string | null };
  accessToken: string;
  refreshToken: string;
}

/** Google's callback (see backend/src/modules/auth/plugin.ts) redirects
 *  here with a short-lived, single-use `?code=` — never the tokens
 *  themselves (see the global "never place access or refresh tokens in
 *  URLs" constraint, and modules/auth/authorizationCode.ts for the code's
 *  own lifecycle). This page's whole job is exchanging that code for a
 *  session through POST /auth/google/exchange. The flow is bound to the
 *  browser tab by a nonce that LoginPage stores in sessionStorage and the
 *  backend echoes as `state`; this page rejects a callback unless they
 *  match. A first-time Google sign-in has no
 *  username yet (`null`) — navigating to /dashboard still works in that
 *  case: RequireUsername (nested under it, see App.tsx) catches the
 *  missing username and redirects to /choose-username itself. */
export function OAuthSuccessPage() {
  const t = useT();
  const { session } = useAuth();
  const [status, setStatus] = useState<"working" | "done" | "error">("working");
  // React 18 StrictMode double-invokes effects in dev mode (mount, run,
  // simulate-unmount, run again) to surface exactly this class of bug:
  // this effect's own `history.replaceState` call mutates the URL as a
  // side effect, so a naive second run would re-parse an already-scrubbed
  // query string, find no code, and stomp the correct "done" status with
  // "error" — even though the session was already set correctly by the
  // first run. It would also try to exchange the SAME code twice, which
  // the backend rejects outright (the code is single-use). This ref makes
  // the actual exchange-and-set-session logic run exactly once no matter
  // how many times the effect itself fires.
  const processedRef = useRef(false);


  useEffect(() => {
    if (session || processedRef.current) return;
    processedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const stateMatches = consumeGoogleOAuthState(params.get("state"));
    if (!code || !stateMatches) {
      window.history.replaceState(null, "", window.location.pathname);
      setStatus("error");
      return;
    }

    // Scrub the code out of the URL before attempting the exchange, not
    // after — it's single-use already, but a FAILED exchange (network
    // error, backend down, code already expired/used) must not leave
    // `?code=` sitting in history either. Reading `code` above already
    // happened, so this doesn't affect the exchange itself.
    window.history.replaceState(null, "", window.location.pathname);

    (async () => {
      try {
        const body = (await publicFetch("/auth/google/exchange", {
          method: "POST",
          body: JSON.stringify({ code })
        })) as ExchangeResponse;
        await setSession({ user: body.user, accessToken: body.accessToken, refreshToken: body.refreshToken }, sessionStorage.getItem("scripta_auth_remember") === "true");
        sessionStorage.removeItem("scripta_auth_remember");

        setStatus("done");
      } catch {
        setStatus("error");
      }
    })();
  }, [session]);

  if (session) return <Navigate to={afterSignIn(session.user.username)} replace />;

  if (status === "error") {
    return (
      <AuthStage>
        <div role="alert">
          <EmptyState
            title={t("shell.signInFailedTitle")}
            body={t("shell.signInFailedBody")}
            action={
              <a href="/login" className={BUTTON_PRIMARY}>
                {t("shell.tryAgain")}
              </a>
            }
          />
        </div>
      </AuthStage>
    );
  }

  return (
    <AuthStage>
      <p role="status" className="text-center text-sm text-(--color-text-dim)">{t("shell.signingYouIn")}</p>
    </AuthStage>
  );
}
