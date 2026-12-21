import { useEffect } from "react";
import type {
  AppRoot,
  AppStatusAction,
  AppStatusItem,
} from "@fungi.computer/agar";
import type { GalleryShow, GallerySort } from "./media-gallery-query.js";
import type { TileSize } from "./tile-size.js";
import { useTileSize } from "./use-tile-size.js";

const sizes = [
  { id: "s", text: "Small thumbnails" },
  { id: "m", text: "Medium thumbnails" },
  { id: "l", text: "Large thumbnails" },
] as const;
const sorts = [
  { id: "newest", text: "Newest" },
  { id: "oldest", text: "Oldest" },
  { id: "favorites", text: "Favorites first" },
] as const;
const shows = [
  { id: "all", text: "All" },
  { id: "images", text: "Images" },
  { id: "videos", text: "Videos" },
] as const;

/** Gallery choices published through the window's single footer owner. */
export function useGalleryControls({
  app,
  computerId,
  tileSize,
  onTileSize,
  sort,
  onSort,
  show,
  onShow,
}: Readonly<{
  app: AppRoot | null;
  computerId: string | null;
  tileSize: TileSize;
  onTileSize: (size: TileSize) => void;
  sort: GallerySort;
  onSort: (sort: GallerySort) => void;
  show: GalleryShow;
  onShow: (show: GalleryShow) => void;
}>) {
  const [saved, save] = useTileSize(app, computerId);
  useEffect(() => {
    onTileSize(saved);
  }, [saved, onTileSize]);
  const items: readonly AppStatusItem[] = [
    {
      kind: "menu",
      id: "thumbnail-size",
      text: tileSize === "s" ? "Small" : tileSize === "l" ? "Large" : "Medium",
      title: "Thumbnail size",
      options: sizes.map((option) => ({
        ...option,
        checked: option.id === tileSize,
      })),
    },
    {
      kind: "menu",
      id: "gallery-sort",
      text: sorts.find((option) => option.id === sort)?.text ?? "Newest",
      title: "Sort",
      options: sorts.map((option) => ({
        ...option,
        checked: option.id === sort,
      })),
    },
    {
      kind: "menu",
      id: "gallery-show",
      text: shows.find((option) => option.id === show)?.text ?? "All",
      title: "Show",
      options: shows.map((option) => ({
        ...option,
        checked: option.id === show,
      })),
    },
  ];
  function activate(action: AppStatusAction): boolean {
    if (action.itemId === "thumbnail-size") {
      const option = sizes.find((option) => option.id === action.optionId);
      if (!option) return false;
      save(option.id);
      return true;
    }
    if (action.itemId === "gallery-sort") {
      const option = sorts.find((option) => option.id === action.optionId);
      if (!option) return false;
      onSort(option.id);
      return true;
    }
    if (action.itemId === "gallery-show") {
      const option = shows.find((option) => option.id === action.optionId);
      if (!option) return false;
      onShow(option.id);
      return true;
    }
    return false;
  }
  return { items, activate };
}
