import { Grid2x2, Grid3x3, Square } from "lucide-react";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Select } from "@fungi.computer/caps/components/select";
import type { GalleryShow, GallerySort } from "./media-gallery-query.js";
import { useEffect } from "react";
import type { AppRoot } from "@fungi.computer/agar";
import type { TileSize } from "./tile-size.js";
import { useTileSize } from "./use-tile-size.js";

const sizes = [
  { value: "s", label: "Small thumbnails", icon: <Grid3x3 /> },
  { value: "m", label: "Medium thumbnails", icon: <Grid2x2 /> },
  { value: "l", label: "Large thumbnails", icon: <Square /> },
] as const;
const sorts: readonly { value: GallerySort; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "favorites", label: "Favorites first" },
];
const shows: readonly { value: GalleryShow; label: string }[] = [
  { value: "all", label: "All" },
  { value: "images", label: "Images" },
  { value: "videos", label: "Videos" },
];

/** One 32px row: what the wall is, then its thumbnail size, order and kinds. */
export function GalleryToolbar({
  app,
  computerId,
  title,
  tileSize,
  onTileSize,
  sort,
  onSort,
  show,
  onShow,
}: Readonly<{
  app: AppRoot | null;
  computerId: string | null;
  title: string;
  /** The size the wall is laid out in; the toolbar keeps it equal to the saved one. */
  tileSize: TileSize;
  onTileSize: (size: TileSize) => void;
  sort: GallerySort;
  onSort: (sort: GallerySort) => void;
  show: GalleryShow;
  onShow: (show: GalleryShow) => void;
}>): React.JSX.Element {
  // The person's saved size lives with this toolbar: the wall follows it.
  const [saved, save] = useTileSize(app, computerId);
  useEffect(() => {
    onTileSize(saved);
  }, [saved, onTileSize]);
  return (
    <div className="prints-gallery-toolbar" data-gallery-toolbar>
      <span className="prints-gallery-toolbar-title">{title}</span>
      <div className="prints-gallery-toolbar-controls">
        <div
          className="prints-size-control"
          role="group"
          aria-label="Thumbnail size"
        >
          {sizes.map((size) => (
            <IconButton
              key={size.value}
              size="sm"
              iconSize="sm"
              aria-label={size.label}
              title={size.label}
              aria-pressed={tileSize === size.value}
              active={tileSize === size.value}
              icon={size.icon}
              onClick={() => {
                save(size.value);
              }}
            />
          ))}
        </div>
        <Select
          className="prints-toolbar-select"
          aria-label="Sort"
          value={sort}
          onChange={(event) => {
            const next = sorts.find(
              (entry) => entry.value === event.target.value,
            );
            if (next) onSort(next.value);
          }}
        >
          {sorts.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </Select>
        <Select
          className="prints-toolbar-select"
          aria-label="Show"
          value={show}
          onChange={(event) => {
            const next = shows.find(
              (entry) => entry.value === event.target.value,
            );
            if (next) onShow(next.value);
          }}
        >
          {shows.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}
