import { useCallback, type ReactNode } from "react";
import { useActiveCollection } from "./activeCollection";
import { useAddCard } from "./addCard";
import type { ProductTileRow } from "./ProductTile";
import { Stepper } from "./ui";
import { useCollectionQuantities } from "./useCollection";

/**
 * "− 2 +" for tiles of cards you own; returns undefined for the rest, so the tile
 * keeps its + button. Adding goes through useAddCard, which may ask which version,
 * and so does taking one away. It removes a raw copy; graded copies are removed on the card's page.
 */
export function useOwnedStepper(userId: string | undefined): (row: ProductTileRow) => ReactNode {
  const { openAdd, openVersions, removeOne, quantityOf, canAdd } = useAddCard();
  const active = useActiveCollection(userId);
  const raw = useCollectionQuantities(userId, active.collectionId);

  return useCallback(
    (row) => {
      const qty = quantityOf(row.id);
      if (!canAdd || qty === 0) return undefined;
      const versions = Object.entries(raw.data ?? {}).filter(
        ([key, n]) => n > 0 && key.startsWith(`${row.id}::`),
      );
      const rawQty = versions.reduce((sum, [, n]) => sum + n, 0);
      return (
        <Stepper
          label={row.name}
          value={qty}
          min={qty - rawQty}
          onChange={(next) => {
            if (next > qty) {
              openAdd(row);
              return;
            }
            if (versions.length > 1) {
              openVersions(row);
              return;
            }
            const finish = versions[0]?.[0].split("::")[1];
            if (finish) removeOne(row, { finish });
          }}
        />
      );
    },
    [openAdd, openVersions, removeOne, quantityOf, canAdd, raw.data],
  );
}
