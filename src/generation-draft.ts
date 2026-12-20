import { referenceKey } from "./reference-mentions.js";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  defaultGenerationDraft,
  type GenerationDraft,
} from "./generation-model.js";

/** The composer and Agent commands edit and submit the same current draft. */
export type GenerationDraftActions = Readonly<{
  /** Read synchronously, including edits made before React's next render. */
  read: () => Readonly<{ values: GenerationDraft; submitting: boolean }>;
  /** Change draft fields together and keep them from being replaced by model defaults. */
  change: (patch: Partial<GenerationDraft>) => void;
  edited: (field: keyof GenerationDraft) => boolean;
  /** Capture the current draft once; another submit while it is pending is refused. */
  submit: () => Promise<boolean>;
}>;

type DraftState = ReturnType<GenerationDraftActions["read"]> &
  Readonly<{ edited: ReadonlySet<string> }>;

/** Current composer values and the shared editing/submission door. */
export type GenerationDraftEditor = Readonly<{
  actions: GenerationDraftActions;
  values: GenerationDraft;
  submitting: boolean;
}>;

/** Own the flat generation draft, model-default protection and pending submission. */
export function useGenerationDraft(
  send: (draft: GenerationDraft) => Promise<boolean>,
): GenerationDraftEditor {
  const [snapshot, setSnapshot] = useState<DraftState>(() => ({
    values: defaultGenerationDraft(),
    edited: new Set<string>(),
    submitting: false,
  }));
  const current = useRef(snapshot);
  const sender = useRef(send);
  sender.current = send;
  const publish = useCallback((next: DraftState) => {
    current.current = next;
    setSnapshot(next);
  }, []);
  const change = useCallback(
    (patch: Partial<GenerationDraft>) => {
      const previous = current.current;
      const referencesChanged =
        patch.references !== undefined &&
        (patch.references.length !== previous.values.references.length ||
          patch.references.some((reference, at) => {
            const before = previous.values.references[at];
            return referenceKey(reference, null) !== referenceKey(before, null);
          }));
      publish({
        ...previous,
        values: {
          ...previous.values,
          ...patch,
          // A new upload starts with its own provenance/default, not the last image's choice.
          ...(referencesChanged &&
            patch.useVirtualAvatar === undefined && {
              useVirtualAvatar: undefined,
            }),
        },
        edited: new Set([...previous.edited, ...Object.keys(patch)]),
      });
    },
    [publish],
  );
  const submit = useCallback(async () => {
    if (current.current.submitting) return false;
    const values = current.current.values;
    publish({ ...current.current, submitting: true });
    try {
      return await sender.current(values);
    } finally {
      publish({ ...current.current, submitting: false });
    }
  }, [publish]);
  const actions = useMemo<GenerationDraftActions>(
    () => ({
      read: () => ({
        values: current.current.values,
        submitting: current.current.submitting,
      }),
      change,
      edited: (field) => current.current.edited.has(field),
      submit,
    }),
    [change, submit],
  );
  return { actions, values: snapshot.values, submitting: snapshot.submitting };
}
