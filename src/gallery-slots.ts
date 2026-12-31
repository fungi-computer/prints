import type { MediaMasonryItem } from "./media-masonry.js";

/** Session-local display reservations, not another transfer/job lifecycle. */
export type GallerySlot = {
  key: string;
  path: string;
  computerId: string;
  width: number;
  height: number;
  /** Captured display copy for this reservation, independent of composer edits. */
  pendingLabel?: string;
  /** Supplier finished; the same reserved tile awaits its existing video. */
  delivery?: "bringing-home";
  /** Local display clock; reopening does not pretend to know the server start time. */
  startedAt?: number;
  resumed?: boolean;
  previewFile?: File;
  resolved?: boolean;
  uploadId?: string;
  error?: string;
};

/** Reservations await admitted work; listed files have a read-admission callback. */
export function isGalleryReservation(
  item: Pick<MediaMasonryItem, "pending" | "onVisible">,
): boolean {
  return item.pending === true && !item.onVisible;
}

/** Newest admission first, then the listed files (already newest first);
 *  a reservation is replaced by its decoded file in place. */
export function galleryWithSlots(
  ready: MediaMasonryItem[],
  slots: GallerySlot[],
  pending: (slot: GallerySlot) => MediaMasonryItem,
): MediaMasonryItem[] {
  const byKey = new Map(ready.map((item) => [item.key, item]));
  const reserved = new Set(slots.map((slot) => slot.key));
  return [
    ...[...slots]
      .reverse()
      .filter((slot) => !slot.resolved || byKey.has(slot.key))
      .map((slot) => {
        const image = byKey.get(slot.key);
        return image && slot.resolved ? image : pending(slot);
      }),
    ...ready.filter((item) => !reserved.has(item.key)),
  ];
}
