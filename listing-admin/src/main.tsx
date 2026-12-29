import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { defaultShouldDehydrateQuery } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import App from "./App";
import { ToastProvider } from "./toast";
import { PersistHydrationGate } from "./PersistHydrationGate";
import { initThemeFromStorage } from "./theme";
import { initPrimaryColor } from "./primaryColor";
import { queryClient, queryPersister } from "./queryClient";
import { USER_COLLECTION_QUERY_PREFIX } from "./useCollection";
import { USER_GRADED_COLLECTION_QUERY_PREFIX } from "./useGradedCollection";
import { USER_WATCHLIST_QUERY_PREFIX } from "./useWatchlist";
import {
  BILLING_PERIOD_QUERY_PREFIX,
  BILLING_QUERY_PREFIX,
  DOWNGRADE_PREVIEW_QUERY_PREFIX,
} from "./billingQuery";
import { IS_OPERATOR_QUERY_PREFIX } from "./useIsOperator";
import { MY_COLLECTIONS_QUERY_PREFIX } from "./useMyCollections";
import {
  ACCEPT_INVITE_QUERY_KEY_PREFIX,
  binderJoinRequestsKey,
  binderMembersKey,
  binderBlockedRequestersKey,
  myJoinBlockKey,
  myJoinRequestKey,
  pendingInvitesKey,
} from "./useBinder";
import { SET_IMAGES_QUERY_PREFIX } from "./useSetImages";
import { hideNativeSplashAfterFirstPaint, initNativeShell } from "./nativeShell";
import "./fonts.css";
import "./styles.css";
import "./ui/tokens.css";
import "./ui/kit.css";
import "./header.css";

// index.html already set both attributes inline; these repeat it in case that
// script did not run.
initThemeFromStorage();
initPrimaryColor();
// There is no Cards/Sealed switch any more. Drop a stored "sealed" so nobody is
// stuck on it with no way back, until the last reader of domainScope.ts is gone.
try {
  localStorage.removeItem("listing-admin-domain");
} catch {
  // private mode: nothing stored
}
// iOS app shell (no-op on the web) — before render so the safe-area class and
// viewport are in place for the first paint. See nativeShell.ts / docs/IOS.md.
initNativeShell();

/**
 * useBinder.ts exports the key builder rather than the prefix constant, so
 * derive the prefix from it instead of re-typing the literal — a renamed key
 * then can't silently stop being excluded from persistence below.
 */
const BINDER_MEMBERS_QUERY_PREFIX = binderMembersKey("")[0];
const PENDING_INVITES_QUERY_PREFIX = pendingInvitesKey("")[0];
const BINDER_JOIN_REQUESTS_QUERY_PREFIX = binderJoinRequestsKey("")[0];
const MY_JOIN_REQUEST_QUERY_PREFIX = myJoinRequestKey("", "")[0];
const BINDER_BLOCKED_QUERY_PREFIX = binderBlockedRequestersKey("")[0];
const MY_JOIN_BLOCK_QUERY_PREFIX = myJoinBlockKey("", "")[0];

const el = document.getElementById("root");
if (el) {
  createRoot(el).render(
    <StrictMode>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: queryPersister,
          maxAge: 1000 * 60 * 60 * 24,
          // Discard any persisted cache written by a different build. Query
          // shapes change across releases (esp. this UI overhaul), and
          // hydrating an incompatible entry can throw and blank the app on
          // first paint. Keying the buster to the build SHA means a stale cache
          // is dropped (one cheap refetch) instead of restored into new code.
          buster: __APP_COMMIT__,
          dehydrateOptions: {
            // Never persist per-user collection data to IndexedDB: even with
            // the userId in the key, there is no reason for it to outlive the
            // session on a shared browser (it is one cheap select to refetch).
            shouldDehydrateQuery: (query) =>
              defaultShouldDehydrateQuery(query) &&
              query.queryKey[0] !== USER_COLLECTION_QUERY_PREFIX &&
              query.queryKey[0] !== USER_GRADED_COLLECTION_QUERY_PREFIX &&
              query.queryKey[0] !== USER_WATCHLIST_QUERY_PREFIX &&
              query.queryKey[0] !== BILLING_QUERY_PREFIX &&
              // §7 downgrade countdown: the renewal window and the preview
              // counts are both per-user billing state, and a persisted
              // preview would keep warning about binders that have since been
              // archived (or stop warning about ones that have not).
              query.queryKey[0] !== BILLING_PERIOD_QUERY_PREFIX &&
              query.queryKey[0] !== DOWNGRADE_PREVIEW_QUERY_PREFIX &&
              // Revoked operators must not keep a cached `true` across sessions.
              query.queryKey[0] !== IS_OPERATOR_QUERY_PREFIX &&
              // Same rule for the collaborative-binder reads, and they carry
              // more than quantities: my-collections holds every binder's
              // share_token, and binder-members holds co-members' names plus
              // (for an owner) their email addresses. Neither should outlive
              // the session in IndexedDB on a shared browser, and a revoked
              // membership must not keep painting from cache.
              query.queryKey[0] !== MY_COLLECTIONS_QUERY_PREFIX &&
              query.queryKey[0] !== BINDER_MEMBERS_QUERY_PREFIX &&
              // pending-invites contains invited email addresses.
              query.queryKey[0] !== PENDING_INVITES_QUERY_PREFIX &&
              // binder-join-requests carries requester emails (owner view);
              // my-join-request is per-user request state. Neither should
              // outlive the session in IndexedDB on a shared browser.
              query.queryKey[0] !== BINDER_JOIN_REQUESTS_QUERY_PREFIX &&
              query.queryKey[0] !== MY_JOIN_REQUEST_QUERY_PREFIX &&
              // binder-blocked-requesters carries the same requester emails;
              // my-join-block is per-user block state. Same reasoning.
              query.queryKey[0] !== BINDER_BLOCKED_QUERY_PREFIX &&
              query.queryKey[0] !== MY_JOIN_BLOCK_QUERY_PREFIX &&
              // Set-image values are signed Storage URLs that expire in a week.
              // Nothing records how old a persisted entry is, so a URL restored
              // from IndexedDB could already be dead (broken images with no
              // refetch until staleTime elapses). Re-signing is one cheap
              // batched call, so these stay session-scoped.
              query.queryKey[0] !== SET_IMAGES_QUERY_PREFIX &&
              // A one-shot invite accept, keyed by token — no reason to persist,
              // and a stale cached success could mislead a later visit.
              query.queryKey[0] !== ACCEPT_INVITE_QUERY_KEY_PREFIX,
          },
        }}
      >
        <PersistHydrationGate>
          <BrowserRouter>
            <ToastProvider>
              <App />
            </ToastProvider>
          </BrowserRouter>
        </PersistHydrationGate>
      </PersistQueryClientProvider>
    </StrictMode>,
  );
  hideNativeSplashAfterFirstPaint();
}
