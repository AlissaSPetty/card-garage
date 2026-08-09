import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { defaultShouldDehydrateQuery } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import App from "./App";
import { PersistHydrationGate } from "./PersistHydrationGate";
import { initThemeFromStorage } from "./theme";
import { queryClient, queryPersister } from "./queryClient";
import { USER_COLLECTION_QUERY_PREFIX } from "./useCollection";
import { USER_GRADED_COLLECTION_QUERY_PREFIX } from "./useGradedCollection";
import { USER_WATCHLIST_QUERY_PREFIX } from "./useWatchlist";
import { BILLING_QUERY_PREFIX } from "./billingQuery";
import { IS_OPERATOR_QUERY_PREFIX } from "./useIsOperator";
import "./fonts.css";
import "./styles.css";

initThemeFromStorage();

const el = document.getElementById("root");
if (el) {
  createRoot(el).render(
    <StrictMode>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: queryPersister,
          maxAge: 1000 * 60 * 60 * 24,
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
              // Revoked operators must not keep a cached `true` across sessions.
              query.queryKey[0] !== IS_OPERATOR_QUERY_PREFIX,
          },
        }}
      >
        <PersistHydrationGate>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </PersistHydrationGate>
      </PersistQueryClientProvider>
    </StrictMode>,
  );
}
