import { Copy, Pencil, Trash2 } from "lucide-react";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { useEffect, useState } from "react";
import { Button } from "@fungi.computer/caps/components/button";
import { Input } from "@fungi.computer/caps/components/input";
import { Textarea } from "@fungi.computer/caps/components/textarea";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@fungi.computer/caps/components/dialog";
import { notifyPrintsError } from "./prints-error-toast.js";
import type { PromptStyle } from "./prompt-styles.js";

export type Editing = Readonly<{
  id?: number | undefined;
  name: string;
  text: string;
}>;

/** The style library: use, create, rename, duplicate or delete saved styles. */
export function PromptStylesDialog({
  styles,
  selected,
  open,
  onOpenChange,
  busy,
  error,
  onSelect,
  onSave,
  onDelete,
}: {
  styles: readonly PromptStyle[];
  selected: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  error: string | null;
  onSelect: (name: string | undefined) => void;
  onSave: (
    style: Editing,
    done: (saved: PromptStyle | undefined) => void,
  ) => void;
  onDelete: (style: PromptStyle, done: () => void) => void;
}): React.JSX.Element {
  useEffect(() => {
    if (open && error) notifyPrintsError(error, "prints-styles-read");
  }, [open, error]);
  const [editing, setEditing] = useState<Editing | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Styles</DialogTitle>
        </DialogHeader>
        <ul className="flex flex-col gap-xs" aria-label="Saved styles">
          {styles.map((style) => (
            <li
              key={style.id}
              className="flex items-center justify-between gap-sm"
            >
              <span className="min-w-0 truncate text-sm" title={style.name}>
                {style.name}
              </span>
              <span className="flex gap-xs">
                <Button
                  size="xs"
                  variant={selected === style.name ? "primary" : "ghost"}
                  type="button"
                  aria-pressed={selected === style.name}
                  onClick={() => {
                    onSelect(style.name);
                    onOpenChange(false);
                  }}
                >
                  Use
                </Button>
                {style.builtIn ? null : (
                  <IconButton
                    aria-label={`Edit ${style.name}`}
                    title="Edit"
                    icon={<Pencil aria-hidden="true" />}
                    type="button"
                    onClick={() => {
                      setEditing(style);
                    }}
                  />
                )}
                <IconButton
                  aria-label={`Duplicate ${style.name}`}
                  title="Duplicate"
                  icon={<Copy aria-hidden="true" />}
                  type="button"
                  onClick={() => {
                    setEditing({
                      name: `${style.name} copy`.slice(0, 64),
                      text: style.text,
                    });
                  }}
                />
                {style.builtIn ? null : (
                  <IconButton
                    aria-label={`Delete ${style.name}`}
                    title="Delete"
                    icon={<Trash2 aria-hidden="true" />}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      onDelete(style, () => {
                        if (selected === style.name) onSelect(undefined);
                        if (editing?.id === style.id) setEditing(null);
                      });
                    }}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
        {editing === null ? (
          <Button
            size="xs"
            type="button"
            onClick={() => {
              setEditing({ name: "", text: "" });
            }}
          >
            New style
          </Button>
        ) : (
          <div className="flex flex-col gap-xs">
            <Input
              placeholder="Style name"
              aria-label="Style name"
              maxLength={64}
              value={editing.name}
              onChange={(event) => {
                setEditing({ ...editing, name: event.currentTarget.value });
              }}
            />
            <Textarea
              placeholder="Describe the style to add to your prompt"
              aria-label="Style text"
              maxLength={8000}
              rows={6}
              value={editing.text}
              onChange={(event) => {
                setEditing({ ...editing, text: event.currentTarget.value });
              }}
            />
            <div className="flex gap-xs">
              <Button
                size="xs"
                variant="primary"
                type="button"
                disabled={
                  busy ||
                  editing.name.trim() === "" ||
                  editing.text.trim() === ""
                }
                onClick={() => {
                  const previous = styles.find((s) => s.id === editing.id);
                  onSave(
                    {
                      id: editing.id,
                      name: editing.name.trim(),
                      text: editing.text,
                    },
                    (saved) => {
                      if (previous && selected === previous.name && saved)
                        onSelect(saved.name);
                      setEditing(null);
                    },
                  );
                }}
              >
                Save style
              </Button>
              <Button
                size="xs"
                variant="ghost"
                type="button"
                onClick={() => {
                  setEditing(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" />}>
            Close
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
