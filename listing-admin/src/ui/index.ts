/**
 * The app's shared UI kit — one import surface for reusable primitives.
 *
 *   import { Button, SegmentedToggle, useDismiss } from "./ui";
 *
 * New, app-wide primitives live in this folder. The generic pieces of the
 * Ledger design still physically live in `collection/CollectionPrimitives.tsx`
 * (alongside a few collection-specific wrappers) and are re-exported here so
 * callers outside `collection/` don't reach across features to find them.
 */

// New shared primitives (this folder)
export { useDismiss } from "./useDismiss";
export { RollingCount } from "./RollingCount";
export {
  AnchoredPopover,
  useAnchoredPopover,
  type AnchorEvent,
} from "./AnchoredPopover";
export {
  Button,
  type ButtonProps,
  type ButtonFamily,
  type ButtonVariant,
} from "./Button";
export { Select, type SelectProps } from "./Select";
export { default as PaidLock, type PaidLockProps, type PaidLockVariant } from "./PaidLock";
export {
  IconUpload,
  IconDownload,
  IconPencil,
  IconTrash,
  IconCalendar,
  IconEye,
  IconEyeOff,
  IconPlus,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconRefresh,
  IconFeedback,
} from "./icons";

// Promoted generic primitives (re-exported from collection/CollectionPrimitives)
export {
  Sparkline,
  TrustGlyph,
  MeterBar,
  Section,
  SkeletonSection,
  SegmentedToggle,
  ViewAllButton,
  DeltaValue,
  ChangePill,
  EmptyNote,
  SkeletonRows,
  LockedPanel,
  QuantityStepper,
  type SegmentOption,
  type BarTone,
} from "../collection/CollectionPrimitives";
