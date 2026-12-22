---
name: deploy-testflight
description: Build the Card Garage iOS app (Capacitor) from the current commit and upload it to App Store Connect / TestFlight. Use when the operator asks to deploy, ship, or push a build to mobile, the iPhone app, or TestFlight.
---

# Deploy to TestFlight

Uploading publishes a build to App Store Connect, so **confirm with the operator before
running it** unless they asked for the upload in this turn. Use `--no-upload` for a
signing/archive dry run.

## Run

```bash
.claude/skills/deploy-testflight/deploy.sh            # test, build, archive, upload
.claude/skills/deploy-testflight/deploy.sh --no-upload  # stop at a signed IPA in listing-admin/ios/App/build/export
```

Flags: `--allow-dirty` (build uncommitted code; normally refused so every build maps to a
SHA), `--skip-tests` (skip `vitest run`). The script takes several minutes, so run it with
a long timeout (600000 ms) or in the background.

What it does, in order (see `deploy.sh`):

1. Picks up the API key if configured (otherwise the Xcode account). Refuses a dirty tree, a
   `listing-admin/.env.local` / `.env.production.local` (Vite would bake a local stack into
   the binary), or a `VITE_SUPABASE_URL` that isn't a hosted `https://<ref>.supabase.co`
   project. TestFlight builds are **production-only**.
2. `npm ci` if needed, `npm run test:run`, `npm run ios:sync` (vite build + `cap sync ios`),
   then fails if `dist/` references `localhost:54321`.
3. `xcodebuild archive` (Release, generic iOS). The build number is the UTC timestamp
   `YYYYMMDDHHMM`, passed as `CURRENT_PROJECT_VERSION`, so it always increases and nothing
   needs committing. The marketing version is `MARKETING_VERSION` in the pbxproj. Bump that
   by hand (Debug + Release) for a new release.
4. `xcodebuild -exportArchive` with `method=app-store-connect`, `destination=upload`, and
   automatic signing. `-allowProvisioningUpdates` lets Xcode create the Apple Distribution
   cert and App Store profile on first run.

## Setup

The app record exists and earlier builds were uploaded from Xcode's Organizer. Signing
works the same way here:

- **Default:** the Apple ID signed in to Xcode → Settings → Accounts (team Pettyfolk LLC).
  `-allowProvisioningUpdates` uses that account for cloud-managed distribution signing and
  the upload.
- **Optional, for headless use or when the Xcode session expires:** an App Store Connect
  Team API key with the App Manager role. Put the `.p8` at
  `~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8` and set `ASC_KEY_ID` +
  `ASC_ISSUER_ID` in `~/.appstoreconnect/card-garage.env`. Never commit the key or paste it
  into chat.
- A production `listing-admin/.env` is required. Fresh worktrees don't have one, so copy it
  from the main checkout.

## Before uploading a release build

- Re-run the payments grep from docs/IOS.md "Known App Store review risks". Every hit must
  sit behind `purchasesAllowed()`:
  `grep -rni "upgrade\|set-sec-plan\|stripe-create" listing-admin/src`
- Building from `main` is the norm. Mention it if the branch is something else.

## After

Report the version, build number, and branch@SHA the script prints. Processing in App
Store Connect takes about 5–60 minutes, and Apple emails when it's done. Internal testers
then get the build in the TestFlight app with no review. External testers need Beta App
Review for the first build of each version.

## Troubleshooting

- **"No Accounts" / "No profiles for 'com.pettyfolk.cardgarage'"**: the Xcode account session
  expired (re-sign-in under Xcode → Settings → Accounts), or the API key lacks the App Manager role.
- **"The bundle version must be higher"**: two uploads landed in the same minute. Rerun.
- **Package resolution errors**: `node_modules` is missing or stale (the SPM manifest points
  into it). Run `npm ci` in `listing-admin/`.
- **Upload rejected for missing icon / alpha channel**: run `npm run ios:icons` (docs/IOS.md
  "Icon and splash").
