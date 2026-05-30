# POST-15 — Shop Organizations & Multi-User

| Field | Value |
|-------|-------|
| **Story ID** | POST-15 |
| **Priority** | Post-MVP #15 |
| **Estimate** | **XL — 6–8 engineering weeks** |
| **Difficulty** | 7.0 / 10 |
| **Depends on** | POST-14, MVP-02 (Shop Stripe subscription) |
| **Displaces** | Enterprise shop tools |

---

## User Story

**As a** card shop owner with three employees,  
**I want** a shared Shop organization with role-based access to buylist and export,  
**So that** my staff uses one subscription without sharing passwords.

---

## Scope

**In:** `organizations`, `organization_members` (owner, admin, staff); invite by email; Stripe subscription linked to org; shared buylist settings; audit log of exports; RLS policies using `organization_id` on shop artifacts.

**Out:** SSO/SAML; fine-grained permissions beyond 3 roles.

---

## Acceptance Criteria

1. Owner invites member → accept → member accesses Shop features under org subscription.
2. Removing member revokes access within 1 min.
3. One active Shop subscription per org.
4. Collection items remain **user-private** unless explicitly shared (future).

---

## Business Rules

1. Org billing owner only manages Stripe portal.
2. Max seats: Shop 5, Enterprise custom.
3. Staff cannot invite owners.

---

## Technical Notes

Supabase custom claims or join table lookup on each request.

Consider Stripe `quantity` for seat-based billing later.

---

## Questions

1. Shared collection inventory for shops vs personal?
2. Separate Enterprise SKU?

---

## Time: 30–40d (6–8w)
