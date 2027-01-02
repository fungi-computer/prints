import type {
  MediaGenerationInput,
  MediaGenerationSession,
} from "@fungi.computer/agar";
import {
  keepPreviousData,
  queryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  generationInputFor,
  resolveReferenceRoles,
  validationMessage,
  type GenerationDraft,
  type MediaModel,
} from "./generation-model.js";
import { formatPrintCost } from "./print-cost.js";
import { withReadDeadline } from "./read-deadline.js";
import {
  plainPlan,
  planSpeech,
  planCharacters,
  type PromptCharacter,
} from "./prompt-characters.js";
import { composePrompt } from "./prompt-styles.js";
import {
  mentionedReferenceNumbers,
  referenceWording,
} from "./reference-mentions.js";

/** How long the draft must hold still before the host is asked for a price. */
const QUOTE_DELAY_MS = 400;
/** How long a price read, or a send waiting for it, gives the host to answer. */
const QUOTE_DEADLINE_MS = 10_000;

/**
 * The settings a send would hand the host for this draft: the same composed
 * prompt (style and characters), merged references with their resolved roles,
 * and generation input, so the quote prices what metering will charge. Null
 * when the draft could not be sent yet (no prompt, over a limit, a refused
 * mention), because a price for something that cannot be made misleads.
 */
export function quoteSettingsFor(
  input: Readonly<{
    draft: GenerationDraft;
    model: MediaModel | undefined;
    styleText: string | undefined;
    characters: readonly PromptCharacter[];
    charactersReady: boolean;
    /** Label number of each attached reference, as the prompt names them. */
    labels: readonly number[];
    computerId: string | null;
  }>,
): MediaGenerationInput["settings"] | null {
  const { draft, model } = input;
  if (model === undefined || draft.prompt.trim() === "") return null;
  if (model.audio?.mode === "speech" && !input.charactersReady) return null;
  const named = mentionedReferenceNumbers(draft.prompt).length > 0;
  const speech =
    model.audio?.mode === "speech"
      ? planSpeech({ prompt: draft.prompt, saved: input.characters })
      : null;
  const plan =
    model.kind === "audio"
      ? (speech ?? plainPlan(draft.prompt))
      : planCharacters({
          prompt: draft.prompt,
          saved: input.characters,
          references: draft.references,
          labels: input.labels,
          wording: (merged) =>
            referenceWording(
              resolveReferenceRoles(merged, model, named),
              model,
            ),
          computerId: input.computerId,
          model: {
            label: model.label,
            maxReferences: model.input.maxReferences,
          },
        });
  if (plan.kind === "refused") return null;
  const references = resolveReferenceRoles(plan.references, model, named);
  const composed = {
    ...draft,
    prompt: composePrompt(
      model.kind === "audio" ? undefined : input.styleText,
      plan.prompt,
    ),
    references,
  };
  if (speech?.kind === "ready" && speech.voice)
    composed.voice = speech.voice.voice;
  if (validationMessage(composed, model) !== undefined) return null;
  // generationInputFor refuses a video size the model does not list; that
  // is the form's own refusal, so there is nothing to price.
  if (
    model.video !== null &&
    !model.video.formats.some(
      (format) =>
        format.width === composed.width && format.height === composed.height,
    )
  )
    return null;
  return generationInputFor(composed, model).settings;
}

type Settled = Readonly<{
  key: string | null;
  settings: MediaGenerationInput["settings"] | null;
}>;

const quoteKeyOf = (settings: MediaGenerationInput["settings"] | null) =>
  settings === null ? null : JSON.stringify(settings);

/** The settings, once their key has held still for `delay` milliseconds. */
function useSettled(
  settings: MediaGenerationInput["settings"] | null,
  delay: number,
): Settled {
  const key = quoteKeyOf(settings);
  const latest = useRef(settings);
  latest.current = settings;
  const [settled, setSettled] = useState<Settled>({ key, settings });
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled({ key, settings: latest.current });
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [key, delay]);
  return settled;
}

/** One host price for settings that have held still; failures are not retried. */
function generationQuoteQuery(
  session: Pick<MediaGenerationSession, "computerId" | "quote"> | undefined,
  settled: Settled,
) {
  return queryOptions({
    queryKey: ["prints", "quote", session?.computerId ?? null, settled.key],
    enabled: session !== undefined && settled.settings !== null,
    queryFn: () => {
      const settings = settled.settings;
      if (session === undefined || settings === null) return null;
      return withReadDeadline(
        "The price",
        () => session.quote(settings),
        QUOTE_DEADLINE_MS,
      );
    },
    staleTime: 60_000,
    retry: false,
  });
}

/** Where a price stands: nothing to price, on its way, known, or the host could not give one. */
export type QuoteStatus =
  | Readonly<{ state: "idle" }>
  /** `price` is the last one known, for the settings before these. */
  | Readonly<{ state: "loading"; price: string | null }>
  | Readonly<{ state: "ready"; price: string | null }>
  /** `failed` when asking went wrong; a host that cannot price has not failed. */
  | Readonly<{ state: "unavailable"; failed: boolean }>;

/**
 * The host's price for the settings and how far along it is, so a control can
 * show a waiting state instead of a missing price. A zero price is `ready`
 * with a null price: free or unknown shows nothing, never "$0".
 */
export function useGenerationQuoteStatus(
  session: Pick<MediaGenerationSession, "computerId" | "quote"> | undefined,
  settings: MediaGenerationInput["settings"] | null,
): QuoteStatus {
  const key = quoteKeyOf(settings);
  const settled = useSettled(settings, QUOTE_DELAY_MS);
  const query = useQuery({
    ...generationQuoteQuery(session, settled),
    placeholderData: keepPreviousData,
  });
  if (settings === null || session === undefined) return { state: "idle" };
  const price =
    query.data == null ? null : formatPrintCost(query.data.costMilliunits);
  if (settled.key !== key || query.isPending || query.isPlaceholderData)
    return { state: "loading", price };
  if (query.isError || query.data == null)
    return { state: "unavailable", failed: query.isError };
  return { state: "ready", price };
}

/** The price beside a key that spends, and the wait a send owes it. */
export type GenerationQuote = Readonly<{
  /** "$1.16"; null when there is nothing to show. */
  price: string | null;
  /** The new settings are still being priced; `price` is the earlier one. */
  updating: boolean;
  /** Asking for the price of these settings failed. */
  unavailable: boolean;
  /**
   * Resolves once the host has priced these settings, so nothing is sent
   * before its price is on screen. Rejects with the cause the first time; a
   * send after that failure was shown goes ahead without a price.
   */
  priced: (settings: MediaGenerationInput["settings"] | null) => Promise<void>;
}>;

/** The host's price for the draft, kept on screen while the draft changes. */
export function useGenerationQuote(
  session: Pick<MediaGenerationSession, "computerId" | "quote"> | undefined,
  settings: MediaGenerationInput["settings"] | null,
): GenerationQuote {
  const client = useQueryClient();
  const status = useGenerationQuoteStatus(session, settings);
  // Keep the price failure a send has already shown while its query is pending.
  const [shownFailure, setShownFailure] = useState<string | null>(null);
  return {
    price:
      status.state === "ready" || status.state === "loading"
        ? status.price
        : null,
    updating: status.state === "loading",
    unavailable:
      (status.state === "unavailable" && status.failed) ||
      (status.state === "loading" && shownFailure === quoteKeyOf(settings)),
    priced: async (sent) => {
      if (session === undefined || sent === null) return;
      const key = quoteKeyOf(sent);
      const options = generationQuoteQuery(session, { key, settings: sent });
      if (
        key === shownFailure ||
        client.getQueryState(options.queryKey)?.status === "error"
      )
        return;
      try {
        await withReadDeadline(
          "The price",
          () => client.query(options),
          QUOTE_DEADLINE_MS,
        );
      } catch (cause) {
        setShownFailure(key);
        throw cause;
      }
    },
  };
}
