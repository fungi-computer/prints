import type { ReactNode } from "react";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { FolderInput, Heart, Trash2 } from "lucide-react";

/** Library-owned commands for the current file, absent outside the Library. */
export type ViewerLibrary = Readonly<{
  favorite: boolean;
  onToggleFavorite: () => void;
  onMove: (() => void) | undefined;
  onDelete: (() => void) | undefined;
  collection: string;
}>;

/** The viewer places existing Library commands beside its own controls. */
export function ViewerActions({
  library,
  download,
  compact = false,
}: {
  library: ViewerLibrary | undefined;
  download: ReactNode;
  /** On touch, Move and Delete are in the viewer's More menu instead. */
  compact?: boolean;
}) {
  return (
    <div
      className="prints-viewer-library-actions"
      role="group"
      aria-label="Print actions"
    >
      {library ? (
        <IconButton
          size="xs"
          iconSize="sm"
          aria-label={library.favorite ? "Unfavorite" : "Favorite"}
          title={library.favorite ? "Unfavorite" : "Favorite"}
          aria-pressed={library.favorite}
          active={library.favorite}
          icon={<Heart fill={library.favorite ? "currentColor" : "none"} />}
          onClick={library.onToggleFavorite}
        />
      ) : null}
      {download}
      {!compact && library?.onMove ? (
        <IconButton
          size="xs"
          iconSize="sm"
          aria-label="Move to collection"
          title="Move to collection"
          icon={<FolderInput />}
          onClick={library.onMove}
        />
      ) : null}
      {!compact && library?.onDelete ? (
        <IconButton
          size="xs"
          iconSize="sm"
          tone="destructive"
          aria-label="Delete"
          title="Delete"
          icon={<Trash2 />}
          onClick={library.onDelete}
        />
      ) : null}
    </div>
  );
}
