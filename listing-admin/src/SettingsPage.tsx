import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { supabase, supabaseUrl } from "./supabaseClient";
import { BILLING_QUERY_PREFIX } from "./billingQuery";
import { normalizeTier, isPaidTier } from "./tierConfig";
import { Button } from "./ui";
import { purchasesAllowed } from "./nativePlatform";
import { IconUpload, IconTrash, IconPencil, IconClose } from "./ui/icons";
import {
  NOTIF_ROWS,
  avatarInitials,
  validateUsername,
  normalizeUsername,
  type NotifKey,
} from "./settings/settingsModel";
import {
  useProfile,
  useUpdateProfile,
  useToggleNotif,
  useUploadAvatar,
  useRemoveAvatar,
  useDeleteAccount,
  type ProfileRow,
} from "./settings/useAccountSettings";
import ChangeEmailEditor from "./settings/ChangeEmailEditor";
import ChangePasswordEditor from "./settings/ChangePasswordEditor";
import UpgradeModal from "./settings/UpgradeModal";
import DeleteAccountModal from "./settings/DeleteAccountModal";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

type NavKey = "account" | "security" | "plan" | "notifications" | "danger";

const NAV_ITEMS: readonly { key: NavKey; label: string; danger?: boolean }[] = [
  { key: "account", label: "Account" },
  { key: "security", label: "Password & security" },
  { key: "plan", label: "Plan & billing" },
  { key: "notifications", label: "Notifications" },
  { key: "danger", label: "Danger zone", danger: true },
];

const TIER_LABEL: Record<string, string> = {
  free: "Free",
  collector_pro: "Collector Pro",
  seller_pro: "Seller Pro",
  collector_seller: "Collector + Seller",
  shop: "Shop",
};
const TIER_PRICE: Record<string, string> = {
  free: "$0",
  collector_pro: "$8/mo",
  seller_pro: "$12/mo",
  collector_seller: "$18/mo",
  shop: "$25/mo",
};

type BillingRow = {
  tier: string;
  status: string;
  stripe_subscription_id: string | null;
  current_period_end: string | null;
};

export default function SettingsPage({ session }: Props) {
  const userId = session.user.id;
  const email = session.user.email ?? "";
  const emailVerified = Boolean(session.user.email_confirmed_at);
  const navigate = useNavigate();

  const [activeNav, setActiveNav] = useState<NavKey>("account");
  const [editing, setEditing] = useState<
    "email" | "password" | "displayName" | "username" | null
  >(null);
  const [modal, setModal] = useState<"upgrade" | "delete" | null>(null);

  const profileQuery = useProfile(userId);
  const profile = profileQuery.data;
  const updateProfile = useUpdateProfile(userId);
  const toggleNotif = useToggleNotif(userId);
  const uploadAvatar = useUploadAvatar(userId);
  const removeAvatar = useRemoveAvatar(userId);
  const deleteAccount = useDeleteAccount(session);

  const { data: billing } = useQuery<BillingRow | null>({
    queryKey: [BILLING_QUERY_PREFIX, userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("tier, status, stripe_subscription_id, current_period_end")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as BillingRow | null;
    },
  });

  const { data: cardCount } = useQuery<number>({
    queryKey: ["settings-owned-count", userId],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("user_collection_cards")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId);
      if (error) throw new Error(error.message);
      return count ?? 0;
    },
  });

  const tier = normalizeTier(billing?.tier);
  const paid = isPaidTier(tier);
  const renewal = billing?.current_period_end
    ? new Date(billing.current_period_end).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  // App Store 3.1.1/3.1.3: in the iOS app the plan section is status-only —
  // no prices, no Upgrade/Manage buttons, no Stripe Checkout or portal, and no
  // copy pointing at buying elsewhere (nativePlatform.ts purchasesAllowed()).
  const canPurchase = purchasesAllowed();

  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [signOutAllBusy, setSignOutAllBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function callStripe(path: string) {
    // Defence in depth: nothing renders a Stripe trigger on iOS, but never
    // open Checkout / the portal from inside the app even if one slips in.
    if (!canPurchase) return;
    setPlanError(null);
    setPlanBusy(true);
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      const body = await res.json();
      if (!res.ok || !body.url) throw new Error(body.error ?? "Something went wrong");
      window.location.href = body.url as string;
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : "Something went wrong");
      setPlanBusy(false);
    }
  }

  async function signOutEverywhere() {
    setSignOutAllBusy(true);
    try {
      await supabase.auth.signOut({ scope: "global" });
    } finally {
      setSignOutAllBusy(false);
    }
  }

  async function onDelete() {
    try {
      await deleteAccount.mutateAsync();
      await supabase.auth.signOut();
      navigate("/", { replace: true });
    } catch {
      /* error surfaced via deleteAccount.error */
    }
  }

  function scrollToSection(key: NavKey) {
    setActiveNav(key);
    document.getElementById(`set-sec-${key}`)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  // Deep link: /settings#set-sec-plan (the header's "Plan & billing" +
  // upgrade CTAs, since /billing was removed 2026-08-08) scrolls to and
  // highlights that section on arrival.
  const location = useLocation();
  useEffect(() => {
    const key = location.hash.replace(/^#set-sec-/, "");
    if (key && key !== location.hash && NAV_ITEMS.some((i) => i.key === key)) {
      scrollToSection(key as NavKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash]);

  const displayName = profile?.display_name ?? "";
  const username = profile?.username ?? "";
  const initials = avatarInitials(displayName || null, email);

  return (
    <div className="app-shell">
      <div className="cg-cd cg-set">
        {/* ── Left settings nav ─────────────────────────────────── */}
        <aside className="cg-set-nav">
          <div className="cg-set-nav-top">
            <div className="cg-set-breadcrumb">
              <Link to="/collection">My Collection</Link>
              <span className="cg-set-crumb-sep">/</span> Settings
            </div>
            <div className="cg-set-userchip">
              <Avatar url={profile?.avatar_url} initials={initials} size="sm" />
              <div className="cg-set-userchip-id">
                <div className="cg-set-userchip-name">{displayName || email}</div>
                <span className={`cg-set-pill ${paid ? "is-pro" : ""}`}>
                  {paid ? "PRO" : "FREE"}
                </span>
              </div>
            </div>
          </div>

          <div className="cg-set-nav-eyebrow">Settings</div>
          <nav className="cg-set-nav-list">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={
                  "cg-set-nav-item" +
                  (activeNav === item.key ? " is-active" : "") +
                  (item.danger ? " is-danger" : "")
                }
                onClick={() => scrollToSection(item.key)}
              >
                <span className="cg-set-nav-dot" aria-hidden />
                {item.key === "plan" && !canPurchase ? "Plan" : item.label}
              </button>
            ))}
          </nav>

          <div className="cg-set-signedin">
            <div className="cg-set-nav-eyebrow">Signed in as</div>
            <div className="cg-set-mono cg-set-signedin-email">{email}</div>
            <button
              type="button"
              className="cg-set-linkbtn"
              onClick={signOutEverywhere}
              disabled={signOutAllBusy}
            >
              {signOutAllBusy ? "Signing out…" : "Sign out of all devices →"}
            </button>
          </div>

          <div className="cg-set-nav-footer">
            Card Garage · <span>{TIER_LABEL[tier]}</span>
          </div>
        </aside>

        {/* ── Content panel ─────────────────────────────────────── */}
        <main className="cg-set-panel">
          <div className="cg-set-panel-head">
            <h1 className="cg-set-h1">Settings</h1>
            <p className="cg-set-panel-sub">
              Manage your account, sign-in, plan and how Card Garage emails you.
            </p>
          </div>

          <div className="cg-set-sections">
            {/* ═══ Account ═══ */}
            <section id="set-sec-account" className="cg-set-section">
              <SectionHead title="Account" eyebrow="WHO YOU ARE" />
              <div className="cg-set-card">
                <div className="cg-set-row cg-set-row--photo">
                  <Avatar url={profile?.avatar_url} initials={initials} size="lg" />
                  <div className="cg-set-row-main">
                    <div className="cg-set-row-label">Profile photo</div>
                    <div className="cg-set-row-desc">
                      PNG, JPG or WebP, up to 2 MB. Shown on shared collections.
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) uploadAvatar.mutate(file);
                      e.target.value = "";
                    }}
                  />
                  <Button
                    family="set"
                    variant="ghost"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadAvatar.isPending}
                    aria-label="Upload avatar"
                    title="Upload avatar"
                    className="cg-iconbtn"
                  >
                    <IconUpload size={15} aria-hidden className="cg-set-btn-icon" />
                    <span className="cg-set-btn-label">{uploadAvatar.isPending ? "Uploading…" : "Upload"}</span>
                  </Button>
                  {profile?.avatar_url && (
                    <Button
                      family="set"
                      variant="quiet"
                      onClick={() => removeAvatar.mutate()}
                      aria-label="Remove avatar"
                      title="Remove avatar"
                      className="cg-iconbtn"
                    >
                      <IconTrash size={15} aria-hidden className="cg-set-btn-icon" />
                      <span className="cg-set-btn-label">Remove</span>
                    </Button>
                  )}
                </div>
                {uploadAvatar.error && (
                  <p className="cg-set-error cg-set-row-error" role="alert">
                    {uploadAvatar.error.message}
                  </p>
                )}

                <InlineTextRow
                  label="Display name"
                  desc="Appears on your public collection"
                  value={displayName}
                  placeholder="—"
                  editing={editing === "displayName"}
                  onEdit={() => setEditing("displayName")}
                  onCancel={() => setEditing(null)}
                  onSave={async (v) => {
                    await updateProfile.mutateAsync({ display_name: v.trim() || null });
                    setEditing(null);
                  }}
                  saving={updateProfile.isPending}
                  error={editing === "displayName" ? updateProfile.error?.message : null}
                />

                <InlineTextRow
                  label="Username"
                  desc={username ? `cardgarage.co/@${username}` : "Pick a public @handle"}
                  value={username}
                  mono
                  prefix="@"
                  placeholder="not set"
                  editing={editing === "username"}
                  onEdit={() => setEditing("username")}
                  onCancel={() => setEditing(null)}
                  validate={validateUsername}
                  transform={normalizeUsername}
                  onSave={async (v) => {
                    await updateProfile.mutateAsync({ username: normalizeUsername(v) });
                    setEditing(null);
                  }}
                  saving={updateProfile.isPending}
                  error={editing === "username" ? updateProfile.error?.message : null}
                />

                <div className="cg-set-row cg-set-row--stacked">
                  <div className="cg-set-row-grid">
                    <div>
                      <div className="cg-set-row-label">Email address</div>
                      <div className="cg-set-row-desc">
                        Used for sign-in and price alerts
                      </div>
                    </div>
                    <div className="cg-set-row-value">
                      <span className="cg-set-mono">{email}</span>
                      {emailVerified && (
                        <span className="cg-set-verified">
                          <i aria-hidden /> VERIFIED
                        </span>
                      )}
                    </div>
                    {editing !== "email" && (
                      <Button
                        family="set"
                        variant="ghost"
                        onClick={() => setEditing("email")}
                        aria-label="Change email"
                        title="Change email"
                        className="cg-set-icon-btn"
                      >
                        <IconPencil size={15} aria-hidden />
                      </Button>
                    )}
                  </div>
                  {editing === "email" && (
                    <ChangeEmailEditor
                      currentEmail={email}
                      onCancel={() => setEditing(null)}
                    />
                  )}
                </div>
              </div>
            </section>

            {/* ═══ Password & security ═══ */}
            <section id="set-sec-security" className="cg-set-section">
              <SectionHead title="Password & security" eyebrow="SIGN-IN" />
              <div className="cg-set-card">
                <div className="cg-set-row cg-set-row--info">
                  <div className="cg-set-row-main">
                    <div className="cg-set-row-label">Magic link sign-in</div>
                    <div className="cg-set-row-desc">
                      We email a one-time link to{" "}
                      <span className="cg-set-mono-inline">{email}</span> — no password
                      needed. Links go to your account email; change it under Account.
                    </div>
                  </div>
                </div>

                <div className="cg-set-row cg-set-row--stacked">
                  <div className="cg-set-row-grid">
                    <div>
                      <div className="cg-set-row-label">Password</div>
                      <div className="cg-set-row-desc">
                        Set a password as a backup way in, or change the one you have.
                      </div>
                    </div>
                    <div className="cg-set-row-value cg-set-row-value--muted">
                      Magic link keeps working
                    </div>
                    {editing !== "password" && (
                      <Button
                        family="set"
                        variant="ghost"
                        onClick={() => setEditing("password")}
                        aria-label="Set or change password"
                        title="Set or change password"
                        className="cg-set-icon-btn"
                      >
                        <IconPencil size={15} aria-hidden />
                      </Button>
                    )}
                  </div>
                  {editing === "password" && (
                    <ChangePasswordEditor
                      onDone={() => setEditing(null)}
                      onCancel={() => setEditing(null)}
                    />
                  )}
                </div>

                <div className="cg-set-row cg-set-row--soon">
                  <div className="cg-set-row-main">
                    <div className="cg-set-row-label">Two-factor authentication</div>
                    <div className="cg-set-row-desc">
                      Require a code from your phone at sign-in
                    </div>
                  </div>
                  <span className="cg-set-soon">Coming soon</span>
                </div>

                <div className="cg-set-row cg-set-row--stacked">
                  <div className="cg-set-sessions-head">
                    <div className="cg-set-row-label">Active sessions</div>
                    <button
                      type="button"
                      className="cg-set-linkbtn cg-set-linkbtn--danger"
                      onClick={signOutEverywhere}
                      disabled={signOutAllBusy}
                    >
                      {signOutAllBusy ? "Signing out…" : "Sign out all"}
                    </button>
                  </div>
                  <div className="cg-set-session-row">
                    <span className="cg-set-session-icon" aria-hidden>▤</span>
                    <div className="cg-set-row-main">
                      <div className="cg-set-session-device">This device</div>
                      <div className="cg-set-row-desc">
                        {navigatorLabel()} · signed in now
                      </div>
                    </div>
                    <span className="cg-set-tag">CURRENT</span>
                  </div>
                  <p className="cg-set-hint">
                    A full device list is on the way. "Sign out all" ends every other
                    session immediately.
                  </p>
                </div>
              </div>
            </section>

            {/* ═══ Plan & billing ═══ */}
            <section id="set-sec-plan" className="cg-set-section">
              <SectionHead
                title={canPurchase ? "Plan & billing" : "Plan"}
                eyebrow={paid ? "YOUR SUBSCRIPTION" : "CURRENT PLAN"}
              />

              {!canPurchase ? (
                <div className={`cg-set-plan-banner ${paid ? "" : "is-free"}`}>
                  <span className={`cg-set-plan-badge ${paid ? "is-pro" : ""}`}>
                    {paid ? "PRO" : "FREE"}
                  </span>
                  <div className="cg-set-plan-banner-main">
                    <div className="cg-set-plan-headline">
                      {paid ? `${TIER_LABEL[tier]} — active` : "Free plan"}
                    </div>
                    <div className="cg-set-plan-sub">
                      {paid
                        ? "All of your plan's features are available in this app."
                        : "You're on the Free plan."}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className={`cg-set-plan-banner ${paid ? "" : "is-free"}`}>
                    <span className={`cg-set-plan-badge ${paid ? "is-pro" : ""}`}>
                      {paid ? "PRO" : "FREE"}
                    </span>
                    <div className="cg-set-plan-banner-main">
                      <div className="cg-set-plan-headline">
                        {paid
                          ? `${TIER_LABEL[tier]} — active`
                          : "Upgrade to Seller Pro"}
                      </div>
                      <div className="cg-set-plan-sub">
                        {paid
                          ? `${renewal ? `Renews ${renewal} · ` : ""}${TIER_PRICE[tier]} · unlimited cards & alerts`
                          : "You're on the Free plan. Unlock unlimited cards, live comps and alerts."}
                      </div>
                    </div>
                    {paid ? (
                      <Button
                        family="set"
                        variant="ghost"
                        onClick={() => callStripe("stripe-create-portal")}
                        disabled={planBusy}
                      >
                        {planBusy ? "…" : "Manage"}
                      </Button>
                    ) : (
                      <Button
                        family="set"
                        variant="primary"
                        onClick={() => setModal("upgrade")}
                      >
                        Upgrade
                      </Button>
                    )}
                  </div>

                  <div className="cg-set-plan-cards">
                    <PlanCard
                      name="Free"
                      price="$0"
                      per="/ forever"
                      current={!paid}
                      features={[
                        "Track up to 100 cards",
                        "Daily price refresh",
                        "3 active price alerts",
                        "Portfolio value chart",
                      ]}
                    />
                    <PlanCard
                      name="Seller Pro"
                      price="$12"
                      per="/ month"
                      accent
                      current={paid}
                      features={[
                        "Unlimited cards & sealed",
                        "Live intraday comps + graded prices",
                        "Unlimited price alerts",
                        "Full set-completion & P&L tracking",
                      ]}
                    />
                  </div>

                  {planError && (
                    <p className="cg-set-error" role="alert">
                      {planError}
                    </p>
                  )}

                  {paid && billing?.stripe_subscription_id && (
                    <div className="cg-set-stripe-row">
                      <span className="cg-set-stripe-icon" aria-hidden>⇱</span>
                      <div className="cg-set-row-main">
                        <div className="cg-set-row-label">Billing is handled by Stripe</div>
                        <div className="cg-set-row-desc">
                          {renewal ? `Renews ${renewal} · ` : ""}manage your card, receipts and
                          invoices in the Stripe billing portal
                        </div>
                      </div>
                      <Button
                        family="set"
                        variant="primary"
                        onClick={() => callStripe("stripe-create-portal")}
                        disabled={planBusy}
                      >
                        {planBusy ? "…" : "Open billing portal →"}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* ═══ Notifications ═══ */}
            <section id="set-sec-notifications" className="cg-set-section">
              <SectionHead title="Notifications" eyebrow="WHAT WE EMAIL" />

              <div className="cg-set-sendingto">
                <span className="cg-set-sendingto-tag">
                  <i className="cg-set-dot" aria-hidden />{" "}
                  {/* Wrapped so the narrowest phones (≤340px) can hide it
                      visually — the label plus the Change button's 44px tap
                      target left almost no room for the email itself, which
                      was truncating to nearly nothing (mobile audit). That
                      rule uses the .sr-only clip treatment rather than
                      `display: none`, so this text is still announced; an
                      aria-label on this roleless wrapper would not reliably
                      be. */}
                  <span className="cg-set-sendingto-tag-text">Sending to</span>
                </span>
                <span className="cg-set-mono" title={email}>{email}</span>
                <button
                  type="button"
                  className="cg-set-linkbtn cg-set-sendingto-change"
                  onClick={() => {
                    setEditing("email");
                    scrollToSection("account");
                  }}
                  aria-label="Change notification email"
                  title="Change notification email"
                >
                  <IconPencil size={14} aria-hidden />
                </button>
              </div>

              <div className="cg-set-card">
                {NOTIF_ROWS.map((row) => {
                  const on = profile ? notifValue(profile, row.key) : true;
                  return (
                    <button
                      key={row.key}
                      type="button"
                      className="cg-set-row cg-set-row--toggle"
                      onClick={() =>
                        toggleNotif.mutate({ key: row.key, value: !on })
                      }
                      aria-pressed={on}
                      disabled={!profile}
                    >
                      <div className="cg-set-row-main">
                        <div className="cg-set-row-label">{row.label}</div>
                        <div className="cg-set-row-desc">{row.desc}</div>
                      </div>
                      <span className={`cg-set-switch ${on ? "is-on" : ""}`}>
                        <i />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* ═══ Danger zone ═══ */}
            <section id="set-sec-danger" className="cg-set-section">
              <SectionHead title="Danger zone" eyebrow="CAREFUL" danger />
              <div className="cg-set-card cg-set-card--danger">
                <div className="cg-set-row">
                  <div className="cg-set-row-main">
                    <div className="cg-set-row-label">Delete account</div>
                    <div className="cg-set-row-desc cg-set-row-desc--danger">
                      Permanently remove your account, collection and alerts. Can't be
                      undone.
                    </div>
                  </div>
                  <Button
                    family="set"
                    variant="danger"
                    onClick={() => setModal("delete")}
                  >
                    Delete account
                  </Button>
                </div>
              </div>
            </section>
          </div>
        </main>
      </div>

      {modal === "upgrade" && canPurchase && (
        <UpgradeModal
          ownedCardCount={cardCount ?? null}
          busy={planBusy}
          error={planError}
          onUpgrade={() => callStripe("stripe-create-checkout")}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "delete" && (
        <DeleteAccountModal
          cardCount={cardCount ?? null}
          sealedCount={null}
          isPaid={paid}
          busy={deleteAccount.isPending}
          error={deleteAccount.error?.message ?? null}
          onConfirm={onDelete}
          onCancel={() => setModal(null)}
        />
      )}
    </div>
  );
}

// ── small building blocks ───────────────────────────────────────────────────

function notifValue(profile: ProfileRow, key: NotifKey): boolean {
  return profile[key];
}

function navigatorLabel(): string {
  if (typeof navigator === "undefined") return "This browser";
  const ua = navigator.userAgent;
  const os = /Mac/.test(ua)
    ? "macOS"
    : /Windows/.test(ua)
      ? "Windows"
      : /Android/.test(ua)
        ? "Android"
        : /iPhone|iPad/.test(ua)
          ? "iOS"
          : "This browser";
  const browser = /Firefox/.test(ua)
    ? "Firefox"
    : /Edg/.test(ua)
      ? "Edge"
      : /Chrome/.test(ua)
        ? "Chrome"
        : /Safari/.test(ua)
          ? "Safari"
          : "";
  return browser ? `${os} · ${browser}` : os;
}

function Avatar({
  url,
  initials,
  size,
}: {
  url: string | null | undefined;
  initials: string;
  size: "sm" | "lg";
}) {
  if (url) {
    return <img className={`cg-set-avatar cg-set-avatar--${size}`} src={url} alt="" />;
  }
  return (
    <span className={`cg-set-avatar cg-set-avatar--${size} cg-set-avatar--ph`} aria-hidden>
      {initials}
    </span>
  );
}

function SectionHead({
  title,
  eyebrow,
  danger,
}: {
  title: string;
  eyebrow: string;
  danger?: boolean;
}) {
  return (
    <div className="cg-set-sechead">
      <h2 className={`cg-set-h2 ${danger ? "is-danger" : ""}`}>{title}</h2>
      <span className="cg-set-eyebrow">{eyebrow}</span>
    </div>
  );
}

function PlanCard({
  name,
  price,
  per,
  features,
  accent,
  current,
}: {
  name: string;
  price: string;
  per: string;
  features: string[];
  accent?: boolean;
  current?: boolean;
}) {
  return (
    <div className={`cg-set-plancard ${current ? "is-current" : ""}`}>
      <div className="cg-set-plancard-head">
        <span className="cg-set-plancard-name">{name}</span>
        {current && <span className="cg-set-tag">CURRENT</span>}
      </div>
      <div className="cg-set-plancard-price">
        <span className="cg-set-price-figure">{price}</span>
        <span className="cg-set-price-per">{per}</span>
      </div>
      <ul className="cg-set-plancard-features">
        {features.map((f) => (
          <li key={f}>
            <span className={accent ? "cg-set-check" : "cg-set-bullet"} aria-hidden>
              {accent ? "✓" : "•"}
            </span>
            {f}
          </li>
        ))}
      </ul>
    </div>
  );
}

// InlineTextRow — a 200/1fr/auto setting row whose value flips to an input on Edit.
function InlineTextRow({
  label,
  desc,
  value,
  placeholder,
  mono,
  prefix,
  editing,
  onEdit,
  onCancel,
  onSave,
  validate,
  transform,
  saving,
  error,
}: {
  label: string;
  desc: string;
  value: string;
  placeholder: string;
  mono?: boolean;
  prefix?: string;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (v: string) => void | Promise<void>;
  validate?: (v: string) => string | null;
  transform?: (v: string) => string;
  saving?: boolean;
  error?: string | null;
}) {
  const [draft, setDraft] = useState(value);
  const [localError, setLocalError] = useState<string | null>(null);

  // Re-seed the draft each time the row enters edit mode.
  const [wasEditing, setWasEditing] = useState(false);
  if (editing && !wasEditing) {
    setWasEditing(true);
    setDraft(value);
    setLocalError(null);
  } else if (!editing && wasEditing) {
    setWasEditing(false);
  }

  function submit() {
    const v = transform ? transform(draft) : draft;
    const invalid = validate ? validate(draft) : null;
    if (invalid) {
      setLocalError(invalid);
      return;
    }
    setLocalError(null);
    void onSave(v);
  }

  if (!editing) {
    return (
      <div className="cg-set-row cg-set-row--grid">
        <div>
          <div className="cg-set-row-label">{label}</div>
          <div className="cg-set-row-desc">{desc}</div>
        </div>
        <div className={`cg-set-row-value ${mono ? "cg-set-mono" : ""}`}>
          {value ? (
            <>
              {prefix}
              {value}
            </>
          ) : (
            <span className="cg-set-row-value--muted">{placeholder}</span>
          )}
        </div>
        <Button
          family="set"
          variant="ghost"
          onClick={onEdit}
          aria-label={`Edit ${label.toLowerCase()}`}
          title={`Edit ${label.toLowerCase()}`}
          className="cg-set-icon-btn"
        >
          <IconPencil size={15} aria-hidden />
        </Button>
      </div>
    );
  }

  return (
    <div className="cg-set-row cg-set-row--stacked">
      <div className="cg-set-row-grid">
        <div>
          <div className="cg-set-row-label">{label}</div>
          <div className="cg-set-row-desc">{desc}</div>
        </div>
        <div className="cg-set-input-wrap cg-set-input-wrap--focus cg-set-row-value">
          {prefix && <span className="cg-set-input-prefix">{prefix}</span>}
          <input
            className="cg-set-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") onCancel();
            }}
          />
        </div>
        <div className="cg-set-inline-actions">
          <Button family="set" variant="quiet" onClick={onCancel} aria-label="Cancel" title="Cancel" className="cg-set-icon-btn">
            <IconClose size={15} aria-hidden />
          </Button>
          <Button
            family="set"
            variant="primary"
            onClick={submit}
            disabled={saving}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
      {(localError || error) && (
        <p className="cg-set-error cg-set-row-error" role="alert">
          {localError || error}
        </p>
      )}
    </div>
  );
}
