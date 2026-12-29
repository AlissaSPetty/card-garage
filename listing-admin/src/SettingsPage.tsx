import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { supabase } from "./supabaseClient";
import { BILLING_QUERY_PREFIX } from "./billingQuery";
import { isPaidTier, normalizeTier, tierAllowsAlerts, type SubscriptionTier } from "./tierConfig";
import { purchasesAllowed } from "./nativePlatform";
import { openFeedback } from "./feedback";
import { useIsOperator } from "./useIsOperator";
import DowngradeCountdownBanner from "./DowngradeCountdownBanner";
import {
  BackTrail,
  Btn,
  Checkbox,
  ColorPicker,
  ConfirmSheet,
  ErrorState,
  Field,
  Hero,
  ListRow,
  Note,
  Page,
  SectionHead,
  Sheet,
  Skeleton,
  SkeletonList,
  Unlock,
} from "./ui";
import { IconCheck } from "./ui/icons";
import { avatarInitials, normalizeUsername, validateUsername } from "./settings/settingsModel";
import {
  useProfile,
  useUpdateProfile,
  useToggleNotif,
  useUploadAvatar,
  useRemoveAvatar,
  useDeleteAccount,
} from "./settings/useAccountSettings";
import ChangeEmailEditor from "./settings/ChangeEmailEditor";
import ChangePasswordEditor from "./settings/ChangePasswordEditor";
import ChangesSheet from "./settings/ChangesSheet";
import { PRIVACY_URL, TERMS_URL } from "./settings/legal";
import {
  FREE_FACTS,
  PRO_FACTS,
  PRO_NAME,
  PRO_PRICE,
  PRO_TRIAL_DAYS,
  TIER_NAME,
  type PlanFact,
} from "./settings/planFacts";
import { shortDate } from "./settings/useDowngrade";
import { useStripe } from "./settings/useStripe";
import "./settings/settings.css";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

type BillingRow = {
  tier: string;
  status: string;
  stripe_subscription_id: string | null;
  current_period_end: string | null;
  had_paid_subscription: boolean | null;
};

type Plan = {
  tier: SubscriptionTier;
  paid: boolean;
  /** "Jan 4", or empty. */
  date: string;
  pastDue: boolean;
  hasSubscription: boolean;
  hadPaid: boolean;
};

const CRUMBS = [
  { label: "Home", to: "/" },
  { label: "Settings", to: "/settings" },
];

/**
 * /settings. `?view=plan|plans|emails` are its sub-pages, so RequireSession and
 * the old #set-sec-plan deep link keep working on the one route.
 */
export default function SettingsPage({ session, onSignOut }: Props) {
  const userId = session.user.id;
  const [params] = useSearchParams();
  const view = params.get("view");

  // Not the bare [prefix, userId] key: useSubscriptionTier caches `tier` alone
  // there, and whichever fetched last would decide the shape.
  const billing = useQuery<BillingRow | null>({
    queryKey: [BILLING_QUERY_PREFIX, userId, "details"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("tier, status, stripe_subscription_id, current_period_end, had_paid_subscription")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as BillingRow | null;
    },
  });

  const tier = normalizeTier(billing.data?.tier);
  const plan: Plan = {
    tier,
    paid: isPaidTier(tier),
    date: shortDate(billing.data?.current_period_end),
    pastDue: billing.data?.status === "past_due",
    hasSubscription: Boolean(billing.data?.stripe_subscription_id),
    hadPaid: Boolean(billing.data?.had_paid_subscription),
  };

  // App Store 3.1.1: the iOS app shows the plan's name and nothing to buy.
  const canPurchase = purchasesAllowed();

  if (view === "emails") return <EmailsView session={session} tier={tier} />;
  if (view === "plan" || view === "plans") {
    if (!canPurchase) return <Navigate to="/settings" replace />;
    if (billing.isPending || billing.isError) {
      return (
        <Page narrow hero={<Hero narrow trail={<BackTrail crumbs={CRUMBS} />} title="Your plan" />}>
          {billing.isPending ? (
            <SkeletonList count={4} />
          ) : (
            <ErrorState title="Your plan didn’t load" onRetry={() => void billing.refetch()} />
          )}
        </Page>
      );
    }
    return view === "plans" ? <PlansView plan={plan} /> : <PlanView userId={userId} plan={plan} />;
  }

  return (
    <MainView
      session={session}
      onSignOut={onSignOut}
      plan={plan}
      billingState={billing.isPending ? "loading" : billing.isError ? "error" : "ready"}
      retryBilling={() => void billing.refetch()}
    />
  );
}

// ── Main page ───────────────────────────────────────────────────────────────

type SheetName = "name" | "username" | "email" | "password" | "signout" | "legal" | "delete";

function MainView({
  session,
  onSignOut,
  plan,
  billingState,
  retryBilling,
}: {
  session: Session;
  onSignOut: () => void;
  plan: Plan;
  billingState: "loading" | "error" | "ready";
  retryBilling: () => void;
}) {
  const userId = session.user.id;
  const email = session.user.email ?? "";
  const navigate = useNavigate();
  const location = useLocation();
  const canPurchase = purchasesAllowed();
  const stripe = useStripe();
  const { isOperator } = useIsOperator(userId);

  const profileQuery = useProfile(userId);
  const profile = profileQuery.data;
  const updateProfile = useUpdateProfile(userId);
  const uploadAvatar = useUploadAvatar(userId);
  const removeAvatar = useRemoveAvatar(userId);
  const deleteAccount = useDeleteAccount(session);

  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const planRef = useRef<HTMLDivElement>(null);
  const close = () => {
    setSheet(null);
    updateProfile.reset();
    deleteAccount.reset();
  };

  // The header, the upgrade links and /billing all point at #set-sec-plan.
  useEffect(() => {
    if (location.hash === "#set-sec-plan" && billingState === "ready") {
      planRef.current?.scrollIntoView?.({ block: "start" });
    }
  }, [location.hash, billingState]);

  async function signOutEverywhere() {
    setSigningOutAll(true);
    try {
      await supabase.auth.signOut({ scope: "global" });
    } finally {
      setSigningOutAll(false);
      setSheet(null);
    }
  }

  async function onDelete() {
    try {
      await deleteAccount.mutateAsync();
      await supabase.auth.signOut();
      navigate("/", { replace: true });
    } catch {
      /* shown in the sheet from deleteAccount.error */
    }
  }

  const displayName = profile?.display_name ?? "";
  const username = profile?.username ?? "";
  const alertsSub = plan.paid || isOperator || !canPurchase
    ? `Price alerts are ${profile?.notif_price_alerts === false ? "off" : "on"}`
    : "Price alerts come with the paid plan";
  const avatarError = uploadAvatar.error ?? removeAvatar.error;

  const hero = (
    <Hero trail={<BackTrail crumbs={CRUMBS.slice(0, 1)} />}>
      <div className="ac-who">
        {profile?.avatar_url ? (
          <img className="ac-avatar" src={profile.avatar_url} alt="" />
        ) : (
          <span className="ac-avatar" aria-hidden="true">
            {avatarInitials(displayName || null, email).slice(0, 2)}
          </span>
        )}
        <div className="ac-who-text">
          <h1 className="cx-h1">{displayName || email}</h1>
          <div className="ac-who-actions">
            <button
              type="button"
              className="cx-link ac-textbtn"
              disabled={uploadAvatar.isPending}
              onClick={() => fileRef.current?.click()}
            >
              {uploadAvatar.isPending ? "Uploading…" : "Change photo"}
            </button>
            {profile?.avatar_url && (
              <button
                type="button"
                className="cx-link ac-textbtn"
                disabled={removeAvatar.isPending}
                onClick={() => removeAvatar.mutate()}
              >
                Remove photo
              </button>
            )}
          </div>
          {avatarError && (
            <p className="cx-error" role="alert">
              {avatarError.message}
            </p>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadAvatar.mutate(file);
            e.target.value = "";
          }}
        />
      </div>
    </Hero>
  );

  return (
    <Page hero={hero} className="ac-settings">
      {billingState === "ready" && plan.pastDue && <DowngradeCountdownBanner userId={userId} />}
      {billingState === "ready" && !plan.pastDue && plan.paid && plan.date && canPurchase && (
        <Note
          title={`Your plan renews ${plan.date}`}
          actions={
            <Btn size="sm" to="/settings?view=plan">
              Manage plan
            </Btn>
          }
        />
      )}

      <div className="ac-cols">
        <div>
          <SectionHead title="Profile" />
          {profileQuery.isPending ? (
            <SkeletonList count={3} />
          ) : profileQuery.isError ? (
            <ErrorState title="Your profile didn’t load" onRetry={() => void profileQuery.refetch()} />
          ) : (
            <>
              <ListRow
                title="Display name"
                sub={displayName || "Add your name"}
                onClick={() => setSheet("name")}
              />
              <ListRow
                title="Username"
                sub={username ? `@${username}` : "Pick a public name"}
                onClick={() => setSheet("username")}
              />
              <ListRow title="Email" sub={email} onClick={() => setSheet("email")} />
            </>
          )}

          <SectionHead title="Your color" />
          <ColorPicker />

          <div id="set-sec-plan" ref={planRef} className="ac-anchor">
            <SectionHead title={plan.paid && canPurchase ? "Plan and billing" : "Your plan"} />
            {billingState === "loading" ? (
              <Skeleton height={60} />
            ) : billingState === "error" ? (
              <ErrorState title="Your plan didn’t load" onRetry={retryBilling} />
            ) : !canPurchase ? (
              <ListRow
                title={TIER_NAME[plan.tier]}
                sub={plan.paid ? "Everything in your plan works here" : undefined}
                right="Active"
              />
            ) : plan.paid ? (
              <>
                <ListRow
                  title={TIER_NAME[plan.tier]}
                  sub={[
                    plan.tier === "seller_pro" ? PRO_PRICE : "",
                    plan.date ? `renews ${plan.date}` : "",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  to="/settings?view=plan"
                />
                {plan.hasSubscription && (
                  <ListRow
                    title="Receipts and payment card"
                    sub="Opens Stripe, who handle payments"
                    onClick={() => void stripe.open("stripe-create-portal")}
                  />
                )}
              </>
            ) : (
              <>
                <ListRow
                  title={TIER_NAME.free}
                  sub={plan.hadPaid ? undefined : "No card on file"}
                  right="Active"
                />
                <Unlock
                  trialAvailable={!plan.hadPaid}
                  busy={stripe.busy}
                  onUnlock={() => void stripe.open("stripe-create-checkout")}
                >
                  Charts, price history, graded prices, price alerts and more binders.
                </Unlock>
                <Btn variant="quiet" block to="/settings?view=plans">
                  Compare the plans
                </Btn>
              </>
            )}
            {stripe.error && (
              <p className="cx-error" role="alert">
                {stripe.error}
              </p>
            )}
          </div>
        </div>

        <div>
          {isOperator && (
            <>
              <SectionHead title="Only you can see this" />
              <ListRow title="Admin" sub="Price checks, updates and failed searches" to="/admin" />
            </>
          )}
          <SectionHead title="Everything else" />
          <ListRow title="Emails we send you" sub={alertsSub} to="/settings?view=emails" />
          <ListRow title="Password and sign-in" onClick={() => setSheet("password")} />
          <ListRow title="Sign out on all devices" onClick={() => setSheet("signout")} />
          <ListRow
            title="Send feedback"
            sub="Tell us what’s broken or missing"
            onClick={openFeedback}
          />
          <ListRow title="Terms and privacy" onClick={() => setSheet("legal")} />
          <Btn variant="outline" onClick={onSignOut}>
            Sign out
          </Btn>
          <Btn variant="danger-quiet" block onClick={() => setSheet("delete")}>
            Delete account
          </Btn>
        </div>
      </div>

      {sheet === "name" && (
        <TextSheet
          title="Display name"
          label="Display name"
          hint="Shown to people you share binders with."
          initial={displayName}
          busy={updateProfile.isPending}
          error={updateProfile.error?.message}
          onClose={close}
          onSave={async (v) => {
            await updateProfile.mutateAsync({ display_name: v.trim() || null });
            close();
          }}
        />
      )}
      {sheet === "username" && (
        <TextSheet
          title="Username"
          label="Username"
          prefix="@"
          hint="Lowercase letters, numbers and underscores."
          initial={username}
          validate={validateUsername}
          busy={updateProfile.isPending}
          error={updateProfile.error?.message}
          onClose={close}
          onSave={async (v) => {
            await updateProfile.mutateAsync({ username: normalizeUsername(v) });
            close();
          }}
        />
      )}
      {sheet === "email" && <ChangeEmailEditor currentEmail={email} onClose={close} />}
      <Sheet
        open={sheet === "password"}
        onClose={close}
        title="Change your password"
        sub="You can also sign in with a link we email you."
      >
        <ChangePasswordEditor onDone={close} onCancel={close} />
      </Sheet>
      <ConfirmSheet
        open={sheet === "signout"}
        title="Sign out on all devices?"
        body="You’ll need to sign in again, here too."
        confirmLabel="Sign out everywhere"
        busyLabel="Signing out…"
        cancelLabel="Stay signed in"
        busy={signingOutAll}
        onConfirm={() => void signOutEverywhere()}
        onClose={close}
      />
      <Sheet open={sheet === "legal"} onClose={close} title="Terms and privacy">
        <ListRow title="Terms of Service" href={TERMS_URL} chevron />
        <ListRow title="Privacy Policy" href={PRIVACY_URL} chevron />
      </Sheet>
      <ConfirmSheet
        open={sheet === "delete"}
        title="Delete your account?"
        body={
          <>
            This removes your collection, price alerts and history. You can’t undo it.
            {plan.paid && " Your plan is canceled and you won’t be charged again."} Shared binders
            pass to someone else in them.
          </>
        }
        typedWord="DELETE"
        danger
        confirmLabel="Delete forever"
        busyLabel="Deleting…"
        cancelLabel="Keep my account"
        busy={deleteAccount.isPending}
        error={deleteAccount.error?.message}
        onConfirm={() => void onDelete()}
        onClose={close}
      />
    </Page>
  );
}

function TextSheet({
  title,
  label,
  hint,
  prefix,
  initial,
  validate,
  busy,
  error,
  onSave,
  onClose,
}: {
  title: string;
  label: string;
  hint: string;
  prefix?: ReactNode;
  initial: string;
  validate?: (v: string) => string | null;
  busy: boolean;
  error?: string;
  onSave: (v: string) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = validate ? validate(draft) : null;
    setInvalid(problem);
    // A failed save is shown from `error`.
    if (!problem) void onSave(draft).catch(() => {});
  }

  return (
    <Sheet open onClose={onClose} title={title}>
      <form onSubmit={submit} noValidate>
        <Field
          label={label}
          prefix={prefix}
          hint={hint}
          error={invalid ?? error}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          autoComplete="off"
          data-autofocus
        />
        <Btn type="submit" block busy={busy}>
          {busy ? "Saving…" : "Save"}
        </Btn>
        <Btn variant="quiet" block onClick={onClose}>
          Cancel
        </Btn>
      </form>
    </Sheet>
  );
}

// ── Sub-pages ───────────────────────────────────────────────────────────────

function EmailsView({ session, tier }: { session: Session; tier: SubscriptionTier }) {
  const userId = session.user.id;
  const profile = useProfile(userId);
  const toggle = useToggleNotif(userId);
  const on = profile.data?.notif_price_alerts ?? true;

  return (
    <Page
      narrow
      className="ac-sub"
      hero={
        <Hero
          narrow
          trail={<BackTrail crumbs={CRUMBS} />}
          title="Emails we send you"
          sub={`Sent to ${session.user.email ?? ""}`}
        />
      }
    >
      {profile.isPending ? (
        <SkeletonList count={1} />
      ) : profile.isError || !profile.data ? (
        <ErrorState title="Your settings didn’t load" onRetry={() => void profile.refetch()} />
      ) : (
        <>
          <Checkbox
            checked={on}
            onChange={(value) => toggle.mutate({ key: "notif_price_alerts", value })}
          >
            <span className="ac-check-title">Price alerts</span>
            <span className="ac-check-sub">When a card or box hits your price</span>
          </Checkbox>
          {toggle.isError && (
            <p className="cx-error" role="alert">
              That didn’t save. Try again.
            </p>
          )}
          {!tierAllowsAlerts(tier) && purchasesAllowed() && (
            <p className="cx-hint">Price alerts come with the paid plan.</p>
          )}
          <p className="cx-hint">You’ll still get sign-in codes and password emails.</p>
        </>
      )}
    </Page>
  );
}

function PlanView({ userId, plan }: { userId: string; plan: Plan }) {
  const stripe = useStripe();
  const [asking, setAsking] = useState(false);
  const price = plan.tier === "seller_pro" ? `, ${PRO_PRICE}` : "";

  return (
    <Page
      narrow
      className="ac-sub"
      hero={
        <Hero
          narrow
          trail={<BackTrail crumbs={CRUMBS} />}
          title="Your plan"
          sub={`${TIER_NAME[plan.tier]}${price}`}
        />
      }
    >
      {plan.pastDue && <DowngradeCountdownBanner userId={userId} />}
      {plan.paid && plan.date && !plan.pastDue && <p className="cx-sub">Your plan renews {plan.date}</p>}
      <ListRow title="Compare the plans" to="/settings?view=plans" />
      {plan.paid && plan.hasSubscription && (
        <>
          <ListRow
            title="Receipts and payment card"
            sub="Opens Stripe, who handle payments"
            onClick={() => void stripe.open("stripe-create-portal")}
          />
          <Btn variant="outline" onClick={() => setAsking(true)}>
            Switch to free
          </Btn>
        </>
      )}
      {stripe.error && !asking && (
        <p className="cx-error" role="alert">
          {stripe.error}
        </p>
      )}
      <ChangesSheet
        open={asking}
        onClose={() => setAsking(false)}
        userId={userId}
        title="Switch to the free plan?"
        sub={plan.date ? `You keep everything until ${plan.date}. After that:` : "After that:"}
      >
        {stripe.error && (
          <p className="cx-error" role="alert">
            {stripe.error}
          </p>
        )}
        <Btn block onClick={() => setAsking(false)}>
          Keep my plan
        </Btn>
        <Btn
          variant="quiet"
          block
          busy={stripe.busy}
          onClick={() => void stripe.open("stripe-create-portal")}
        >
          Switch to free
        </Btn>
      </ChangesSheet>
    </Page>
  );
}

function Facts({ title, facts }: { title: string; facts: readonly PlanFact[] }) {
  return (
    <section>
      <SectionHead title={title} />
      <ul className="ac-facts">
        {facts.map((f) => (
          <li key={f.title}>
            <IconCheck size={22} aria-hidden />
            <span>
              <strong>{f.title}</strong>
              {f.sub && <span>{f.sub}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PlansView({ plan }: { plan: Plan }) {
  const stripe = useStripe();
  return (
    <Page
      className="ac-sub"
      hero={
        <Hero
          trail={<BackTrail crumbs={CRUMBS} />}
          title={`Free or ${PRO_NAME}`}
          sub="Switch back to free whenever you like."
        />
      }
    >
      <div className="ac-cols">
        <Facts
          title={plan.paid ? "What free includes" : "What you have now, free"}
          facts={FREE_FACTS}
        />
        <Facts
          title={plan.paid ? `What ${PRO_NAME} adds, yours now` : `What ${PRO_NAME} adds`}
          facts={PRO_FACTS}
        />
      </div>
      {!plan.paid && (
        <div className="ac-cta">
          <Btn
            block
            busy={stripe.busy}
            onClick={() => void stripe.open("stripe-create-checkout")}
          >
            {plan.hadPaid ? `Unlock for ${PRO_PRICE}` : `Try it free for ${PRO_TRIAL_DAYS} days`}
          </Btn>
          <p className="cx-hint">
            {plan.hadPaid ? "Cancel anytime." : `Then ${PRO_PRICE}. Cancel anytime.`}
          </p>
          {stripe.error && (
            <p className="cx-error" role="alert">
              {stripe.error}
            </p>
          )}
        </div>
      )}
    </Page>
  );
}
