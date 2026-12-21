import type {
  AppRoot,
  AppStatusActionHandler,
  AppStatusItem,
} from "@fungi.computer/agar";
import {
  AppStatusBar,
  AppStatusControl,
} from "@fungi.computer/caps/blocks/app-status-bar";
import { useState, type ReactNode } from "react";

/**
 * A stand-in for the shell's window status bar in standalone stories: it
 * draws the App's declared footer items and returns their clicks.
 */
export function useWorkbenchStatusBar(note?: ReactNode) {
  const [items, setItems] = useState<readonly AppStatusItem[]>([]);
  const [channel] = useState(() => {
    let handler: AppStatusActionHandler | undefined;
    const status: Pick<AppRoot["ui"], "reportStatus" | "onStatusAction"> = {
      reportStatus: (next) => {
        setItems(next);
        return Promise.resolve();
      },
      onStatusAction: (next) => {
        handler = next;
        return () => {
          if (handler === next) handler = undefined;
        };
      },
    };
    return {
      status,
      act: (itemId: string, optionId?: string) =>
        handler?.(optionId === undefined ? { itemId } : { itemId, optionId }),
    };
  });
  const bar = (
    <AppStatusBar aria-label="Workbench window status">
      {items.map((item) => (
        <AppStatusControl
          key={item.id}
          item={item}
          container={document.body}
          onUse={(_key, optionId) => {
            void channel.act(item.id, optionId);
          }}
        />
      ))}
      {note}
    </AppStatusBar>
  );
  return { status: channel.status, bar };
}
