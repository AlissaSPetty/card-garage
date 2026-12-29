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

// ── The redesign kit (class prefix cx-). Examples of every piece:
//    docs/design/collector-redesign/KIT.md. New screens use only these.
export { cx } from "./cx";
export { Page, Hero, SectionHead } from "./Layout";
export { BackTrail, type Crumb } from "./BackTrail";
export { CardTile, BoxTile, CardArt, BoxArt, OwnedCheck, Shelf, TileGrid } from "./Tiles";
export {
  Segmented,
  SortBar,
  Chip,
  ChipRow,
  FilterButton,
  Stepper,
  Toggle,
  Checkbox,
  ColorPicker,
  type SegOption,
  type SortDir,
  type SortOption,
} from "./Controls";
export { Sheet, ConfirmSheet, type SheetProps } from "./Sheet";
export { Btn, type BtnProps, type BtnVariant } from "./Btn";
export { Field, type FieldProps } from "./Field";
export { ListRow, Meter, Delta, ConfidenceBars, formatMoney } from "./Rows";
export {
  Note,
  EmptyState,
  ErrorState,
  StillStuck,
  Skeleton,
  SkeletonTiles,
  SkeletonList,
} from "./States";
export { SetLogo } from "./SetLogo";
export { Unlock } from "./Unlock";
export { ArtViewer } from "./ArtViewer";
export { useModalLayer } from "./modalLayer";

// ── Older shared primitives, for screens not rebuilt yet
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
  IconStar,
  IconHome,
  IconSets,
  IconSearch,
  IconCollection,
  IconDeals,
  IconBell,
  IconSun,
  IconMoon,
  IconChevronDown,
  IconCheck,
  IconFilter,
  IconShare,
  IconLink,
  IconLock,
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
