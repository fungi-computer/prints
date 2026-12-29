import type { ReactNode } from "react";
import type { AppRoot } from "@fungi.computer/agar";
import { KeycapButton } from "@fungi.computer/caps/components/keycap";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@fungi.computer/caps/components/dropdown-menu";
import { Download, MoreHorizontal } from "lucide-react";
import type { GallerySource } from "./media-gallery.js";
import { usePrintDownload } from "./use-print-download.js";

/** Prepare stripped bytes ahead of the click; retain host-save activation. */
export function PrintDownloadButton({
  source,
  app,
  presentation = "key",
  menuItems,
}: {
  source: GallerySource;
  app: AppRoot | null;
  /**
   * "key" is the Download keycap, "icon" a compact toolbar button.
   * "menu" puts Download first in a "More" menu, followed by `menuItems`;
   * preparation still starts on mount.
   */
  presentation?: "key" | "icon" | "menu";
  menuItems?: ReactNode;
}) {
  const {
    start: startDownload,
    title,
    disabled,
    busy,
  } = usePrintDownload(source, app);
  return (
    <>
      {presentation === "menu" ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <IconButton
                size="default"
                iconSize="md"
                icon={<MoreHorizontal />}
                aria-label="More"
                title="More"
              />
            }
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={disabled}
              title={title}
              onSelect={startDownload}
            >
              Download
            </DropdownMenuItem>
            {menuItems}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : presentation === "icon" ? (
        <IconButton
          size="xs"
          iconSize="sm"
          aria-label="Download"
          title={title}
          disabled={disabled}
          aria-busy={busy}
          icon={<Download />}
          onClick={startDownload}
        />
      ) : (
        <KeycapButton
          type="button"
          label="Download"
          aria-label="Download"
          title={title}
          disabled={disabled}
          aria-busy={busy}
          icon={<Download size={16} aria-hidden="true" />}
          onClick={startDownload}
        />
      )}
    </>
  );
}
