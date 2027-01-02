import { useCreditRefusalNotices } from "./generation-quote.js";
import { generatedReferenceDefault } from "./print-output-details.js";
import { AppError, mediaGeneration } from "@fungi.computer/agar";
import { readFailureMessage, withStopDeadline } from "./read-deadline.js";
import {
  describeAppError,
  type ErrorDescription,
} from "@fungi.computer/agar/errors";
import { useComputerId } from "@fungi.computer/agar/react";
import { computerWriteFile } from "@fungi.computer/agar/computer";
import {
  mediaGenerationReferenceSchema,
  type MediaGenerationReference,
  type MediaGenerationSession,
} from "@fungi.computer/agar/media";
import { queryKeys } from "@fungi.computer/agar/query";
import {
  useInfiniteQuery,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from "@tanstack/react-query";
import { Option, Schema } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  describeGenerationError,
  draftFromInput,
  wallSizeFor,
  generationFailureOf,
  storedFailureRetryable,
  storedFailureNeedsCredit,
  storedFailureTile,
  generationDestinationFor,
  generationInputFor,
  generationPendingLabel,
  maybeUnsent,
  modelFor,
  requestIsOver,
  resolveReferenceRoles,
  validationMessage,
  GENERATION_UNAVAILABLE_REASON,
  type GenerationDraft,
  type GenerationRecord,
  type GenerationState,
} from "./generation-model.js";
import { modelName } from "./model-name.js";

import { retryPressMs } from "./generation-limit.js";
import {
  operationInputFor,
  operationModelFor,
  operationRefusal,
  OPERATION_LABELS,
  type OperationSource,
  type PrintOperation,
} from "./print-operations.js";
import { mediaModelsQuery } from "./media-queries.js";
import { galleryKeys } from "./media-gallery-query.js";
import {
  completeGeneration,
  failGeneration,
  forgetGeneration,
  listGenerations,
  rememberGeneration,
  replaceGeneration,
  startGeneration,
} from "./media-recovery.js";
import {
  normalizePendingGeneration,
  type GenerationFailure,
  type PendingGeneration,
} from "./media-recovery-contract.js";
import {
  composePrompt,
  promptLengthMessage,
  promptLimitFor,
  type PromptStyle,
} from "./prompt-styles.js";
import {
  plainPlan,
  planSpeech,
  planCharacters,
  type PromptCharacter,
} from "./prompt-characters.js";
import {
  mentionedReferenceNumbers,
  referenceWording,
  relabelReferenceMentions,
} from "./reference-mentions.js";
import type { useMediaFolder } from "./media-folder.js";
import type { GallerySlot } from "./gallery-slots.js";
import { reportCatchFailure } from "./log-event.js";

import type { MediaConnection } from "./media-gallery.js";
export type GenerationEffects = {
  reserve: (slot: GallerySlot) => void;
  saved: (record: GenerationRecord, connection: MediaConnection) => void;
  failed: (key: string, message: string) => void;
  /** Drop a reserved slot whose run was stopped, so the remembered record's Retry and Dismiss tile shows. */
  release: (key: string) => void;
  /** One presentation owner for admission, execution and recovery failures. */
  notifyFailure: (message: string) => void;
};
type RecoveryPage = Awaited<ReturnType<typeof listGenerations>>;
type RecoveryPages = InfiniteData<RecoveryPage, string | null>;
type Command = {
  settled?: ((record: GenerationRecord | null) => void) | undefined;
  connection: MediaConnection;
  reference: MediaGenerationReference;
  input: ReturnType<typeof generationInputFor>;
  draft: GenerationDraft;
  /** The prompt and own reference count as typed, before composition. */
  typed: { prompt: string; references: number };
  /** Name of the style whose text leads `input.settings.prompt`. */
  style?: string | undefined;
  /** Saved characters whose text and references `input` was composed with. */
  characters?: readonly string[] | undefined;
};
type Run = Command & {
  resumed?: boolean;
  /** Its file is already on the wall; only the print's details are missing. */
  onWall?: boolean;
  /** When the person pressed Retry on a failed run: a request then found to be over is replaced. */
  pressedAt?: number;
  session: MediaGenerationSession;
  controller: AbortController;
  recoveryKey: QueryKey;
  ticket: number;
};
/** The old request was replaced; this one runs the same command in its place. */
type Replacement = Readonly<{ replacement: MediaGenerationReference }>;
/** One run's failure, kept beside the others so none overwrites another. */
type RunFailure = Readonly<{
  requestId: string;
  path: string;
  failure: GenerationFailure;
  mediaKind: Extract<GenerationState, { kind: "error" }>["mediaKind"];
  message: string;
  action: ErrorDescription["action"] | undefined;
  /** False when running the same request again would fail the same way. */
  retryable: boolean;
  /** What the run was asked for, so the failure says which print. */
  prompt: string;
}>;
const readReference = Schema.decodeUnknownOption(
  Schema.Struct({ reference: mediaGenerationReferenceSchema }),
);

/** Failures that say Prints stopped hearing, not how the work ended. */
const unheard: ReadonlySet<string> = new Set([
  "HOST_FAILURE",
  "DISCONNECTED",
  "TIMEOUT",
]);
/**
 * Whether a failed run's result may still be waiting: the host took it and the
 * remembered failure is not its verdict. The next opening asks again with the
 * same request, which collects a late result and starts nothing new.
 */
const mayStillArrive = (record: PendingGeneration) =>
  record.failure?.beforeProvider !== true &&
  record.started === true &&
  unheard.has(record.failure?.reason ?? "");

/** Query owns durable recovery pages and mutations; native attempts own cancellation. */
export function useMediaGeneration({
  connection,
  folder,
  effects,
  styles,
  characters,
  charactersReady,
  savedPaths,
}: {
  connection: MediaConnection | null;
  folder: ReturnType<typeof useMediaFolder>;
  effects: GenerationEffects;
  styles: readonly PromptStyle[];
  characters: readonly PromptCharacter[];
  charactersReady: boolean;
  /** Files the wall lists on the selected Computer. */
  savedPaths: ReadonlySet<string>;
}) {
  const app = connection?.app ?? null;
  const computerId = useComputerId(app);
  const current = useRef(connection);
  current.current = connection;
  const callbacks = useRef(effects);
  callbacks.current = effects;
  const client = useQueryClient();
  const key = queryKeys.of(app, "prints", "generation");
  const recoveryKey = [...key, "recovery"];
  const modelQuery = useQuery(mediaModelsQuery(app));
  const session = modelQuery.isError ? undefined : modelQuery.data;
  const models = session?.models ?? [];
  const mediaCapability = app?.capabilities.has(mediaGeneration) === true;
  const canGenerate = session?.canGenerate ?? false;
  const modelsError = modelQuery.error
    ? readFailureMessage(modelQuery.error)
    : session?.models.length === 0
      ? "No models are available for this Computer."
      : null;
  const pending = useInfiniteQuery<
    RecoveryPage,
    Error,
    RecoveryPages,
    QueryKey,
    string | null
  >({
    queryKey: recoveryKey,
    enabled: app !== null && computerId !== null,
    initialPageParam: null,
    queryFn: async ({ pageParam, signal }) => {
      if (!app)
        throw new AppError("Prints disconnected", {
          code: "DISCONNECTED",
          retryable: true,
        });
      if (app.context.get().computerId !== computerId)
        throw new AppError("Computer selection changed", {
          code: "SELECTION_CHANGED",
          retryable: false,
        });
      const page = await listGenerations(app.capabilities, pageParam);
      signal.throwIfAborted();
      return page;
    },
    getNextPageParam: (page: RecoveryPage) => page.next,
  });
  const records = useMemo(
    () =>
      Array.from(
        new Map<string, PendingGeneration>(
          pending.data?.pages
            .flatMap((page) => page.records)
            .map((record) => [record.reference.requestId, record]) ?? [],
        ).values(),
      ),
    [pending.data],
  );
  const active = useRef(new Map<string, AbortController>());
  const autoResumed = useRef(new Set<string>());
  const ticket = useRef(0);
  /** Every run's command until it succeeds or is dismissed, by request id. */
  const commands = useRef(new Map<string, Command>());
  /** Runs the person stopped, so their abort records a Retry-able failure. */
  const stopping = useRef(new Map<string, Promise<boolean>>());
  const [failures, setFailures] = useState<readonly RunFailure[]>([]);
  const creditRecords = [
    ...new Map(
      [
        ...records,
        ...failures.flatMap((failure) => {
          const command = commands.current.get(failure.requestId);
          return command === undefined
            ? []
            : [{ ...command, failure: failure.failure }];
        }),
      ].map((record) => [record.reference.requestId, record]),
    ).values(),
  ];
  const creditNotices = useCreditRefusalNotices(app, session, creditRecords);

  const [admissionError, setAdmissionError] = useState<Extract<
    GenerationState,
    { kind: "error" }
  > | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const refuseAdmission = (
    failure: Extract<GenerationState, { kind: "error" }>,
  ) => {
    setAdmissionError(failure);
    callbacks.current.notifyFailure(failure.message);
  };
  const failRecovery = (message: string) => {
    setRecoveryError(message);
    callbacks.current.notifyFailure(message);
  };
  const reportedRecoveryQueryError = useRef<Error | null>(null);
  useEffect(() => {
    if (reportedRecoveryQueryError.current === pending.error) return;
    reportedRecoveryQueryError.current = pending.error;
    if (pending.error)
      callbacks.current.notifyFailure(describeAppError(pending.error).message);
  }, [pending.error]);
  const selected = (command: Command) =>
    current.current === command.connection &&
    command.connection.app.context.get().computerId ===
      command.reference.computerId;
  /** Show a remembered run as failed (or running again) without waiting for a refetch. */
  const markFailure = (
    queryKey: QueryKey,
    requestId: string,
    failure: GenerationFailure | undefined,
  ) => {
    client.setQueryData<RecoveryPages>(
      queryKey,
      (previous) =>
        previous && {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            records: page.records.map((record) =>
              record.reference.requestId === requestId
                ? { ...record, failure }
                : record,
            ),
          })),
        },
    );
  };
  const removeRecord = (queryKey: QueryKey, requestId: string) => {
    client.setQueryData<RecoveryPages>(
      queryKey,
      (previous) =>
        previous && {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            records: page.records.filter(
              (record) => record.reference.requestId !== requestId,
            ),
          })),
        },
    );
  };
  /** Show a run that is not in the remembered list yet, with its failure. */
  const upsertRecord = (queryKey: QueryKey, record: PendingGeneration) => {
    client.setQueryData<RecoveryPages>(queryKey, (previous) => {
      if (!previous) return previous;
      const known = previous.pages.some((page) =>
        page.records.some(
          (entry) => entry.reference.requestId === record.reference.requestId,
        ),
      );
      if (known) return previous;
      return {
        ...previous,
        pages: previous.pages.map((page, at) =>
          at === 0 ? { ...page, records: [record, ...page.records] } : page,
        ),
      };
    });
  };
  const generate = useMutation({
    mutationKey: [...key, "run"],
    mutationFn: async (run: Run): Promise<GenerationRecord | Replacement> => {
      run.controller.signal.throwIfAborted();
      const pendingRecord = normalizePendingGeneration({
        reference: run.reference,
        input: run.input,
        typed: run.typed,
        style: run.style,
        characters: run.characters,
      });
      const remembered = await rememberGeneration(
        run.connection.app.capabilities,
        pendingRecord,
      );
      // Another window already replaced this request; only join that one.
      if ("successor" in remembered)
        return { replacement: remembered.successor };
      markFailure(run.recoveryKey, run.reference.requestId, undefined);
      run.controller.signal.throwIfAborted();
      const attempt = await run.session.restoreAttempt(run.reference);
      let result;
      try {
        result = await attempt.generate(pendingRecord.input, {
          signal: run.controller.signal,
          onStarted: () => {
            void startGeneration(
              run.connection.app.capabilities,
              run.reference,
            ).catch((failed: unknown) => {
              reportCatchFailure("start-generation", failed);
            });
          },
          onDelivery: () => {
            if (!selected(run)) return;
            const model = modelFor(
              run.session.models,
              run.input.settings.model,
            );
            callbacks.current.reserve({
              key: `${run.reference.computerId}:${run.input.destination.path}`,
              computerId: run.reference.computerId,
              path: run.input.destination.path,
              ...wallSizeFor(model, run.draft),
              delivery: "bringing-home",
            });
          },
        });
      } catch (cause) {
        // Retry asks with the original request first: a result already paid for
        // comes back under it. Only a request that ended for good is replaced,
        // and only by the press itself, not by an answer minutes later.
        if (
          run.pressedAt === undefined ||
          Date.now() - run.pressedAt > retryPressMs ||
          !requestIsOver(cause)
        )
          throw cause;
        run.controller.signal.throwIfAborted();
        const next = await run.session.createAttempt();
        const candidate = next.reference;
        next[Symbol.dispose]();
        const { successor } = await replaceGeneration(
          run.connection.app.capabilities,
          run.reference,
          candidate,
        );
        return { replacement: successor };
      } finally {
        attempt[Symbol.dispose]();
      }
      await completeGeneration(
        run.connection.app.capabilities,
        pendingRecord.reference,
        result,
      );
      return { input: run.input, result };
    },
    onMutate: (run) => {
      if (run.onWall || !selected(run) || run.controller.signal.aborted) return;
      const model = modelFor(run.session.models, run.input.settings.model);
      const slot: GallerySlot = {
        key: `${run.reference.computerId}:${run.input.destination.path}`,
        computerId: run.reference.computerId,
        path: run.input.destination.path,
        ...wallSizeFor(model, run.draft),
        pendingLabel: generationPendingLabel(model),
      };
      if (model?.kind === "video") {
        slot.startedAt = Date.now();
        slot.resumed = run.resumed === true;
      }
      callbacks.current.reserve(slot);
    },
    onSuccess: (record, run) => {
      removeRecord(run.recoveryKey, run.reference.requestId);
      commands.current.delete(run.reference.requestId);
      if ("replacement" in record) {
        if (selected(run) && !run.controller.signal.aborted)
          begin({
            ...run,
            reference: record.replacement,
            pressedAt: undefined,
          });
        else
          callbacks.current.release(
            `${run.reference.computerId}:${run.input.destination.path}`,
          );
        return;
      }
      if (run.onWall) {
        const { app: owner } = run.connection;
        for (const queryKey of [
          queryKeys.of(owner, "prints", "output-details"),
          galleryKeys.describedAll(owner),
        ])
          void client.invalidateQueries({ queryKey });
        return;
      }
      if (!selected(run) || run.controller.signal.aborted) return;
      callbacks.current.saved(record, run.connection);
    },
    onError: async (cause, run) => {
      reportCatchFailure("generate-media", cause, {
        requestId: run.reference.requestId,
      });
      if (run.onWall) {
        // The picture is there, so nothing failed for the person. The record
        // stays, and the next opening asks again.
        commands.current.delete(run.reference.requestId);
        return;
      }
      if (run.controller.signal.aborted) {
        // Only the person's Stop is a result worth keeping; closing Prints is not.
        const hostStop = stopping.current.get(run.reference.requestId);
        if (hostStop !== undefined) {
          // Retry shows once the host answered, so it cannot overtake the stop.
          const confirmed = await hostStop;
          stopping.current.delete(run.reference.requestId);
          const stopped: GenerationFailure = {
            reason: "CANCELLED",
            message: confirmed
              ? "Stopped. Work that was already sent may still be charged; Billing shows it. Retry to run it again."
              : "Prints couldn’t confirm the stop, so this may still finish and be charged. Retry to check for it.",
          };
          void failGeneration(
            run.connection.app.capabilities,
            run.reference,
            stopped,
          ).catch((failed: unknown) => {
            reportCatchFailure("fail-generation", failed);
          });
          upsertRecord(
            run.recoveryKey,
            normalizePendingGeneration({
              reference: run.reference,
              input: run.input,
              typed: run.typed,
              style: run.style,
              characters: run.characters,
              failure: stopped,
            }),
          );
          markFailure(run.recoveryKey, run.reference.requestId, stopped);
        }
        callbacks.current.release(
          `${run.reference.computerId}:${run.input.destination.path}`,
        );
        return;
      }
      const model = modelFor(run.session.models, run.input.settings.model);
      const context = {
        model: model === undefined ? undefined : modelName(model),
        mediaKind: model?.kind,
        requestId: run.reference.requestId,
      };
      const failure = generationFailureOf(cause, context);
      // The reason is remembered with the run, so it outlives a reload.
      void failGeneration(
        run.connection.app.capabilities,
        run.reference,
        failure,
      ).catch((failed: unknown) => {
        reportCatchFailure("fail-generation", failed);
      });
      if (!selected(run)) return;
      markFailure(run.recoveryKey, run.reference.requestId, failure);
      const described = describeGenerationError(cause, context);
      const runFailure: RunFailure = {
        failure,
        requestId: run.reference.requestId,
        path: run.input.destination.path,
        mediaKind: model?.kind ?? null,
        message: described.message,
        action: described.action,
        retryable: storedFailureRetryable(failure),
        prompt: run.typed.prompt,
      };
      setFailures((previous) => [
        ...previous.filter((entry) => entry.requestId !== runFailure.requestId),
        runFailure,
      ]);
      folder.recheck();
      // Say why once when the run fails; the tile and Activity keep the cause
      // available after the toast disappears. Out of credit needs no toast: the
      // tile and its Activity row already say it and open Billing.
      if (!storedFailureNeedsCredit(failure) && described.action !== "billing")
        callbacks.current.notifyFailure(described.message);
      callbacks.current.failed(
        `${run.reference.computerId}:${run.input.destination.path}`,
        storedFailureTile(failure),
      );
    },
    onSettled: (result, _cause, run) => {
      // A replacement run carries `settled` on and answers it itself.
      if (result === undefined || !("replacement" in result))
        run.settled?.(
          selected(run) && !run.controller.signal.aborted
            ? (result ?? null)
            : null,
        );
      if (active.current.get(run.reference.requestId) === run.controller)
        active.current.delete(run.reference.requestId);
    },
  });
  const discard = useMutation({
    mutationKey: [...key, "discard"],
    mutationFn: async (
      run: Command & { recoveryKey: QueryKey; controller: AbortController },
    ) => {
      // Dismissing stops the run too: without a final answer it could go on,
      // and be paid for, with nothing left here to show it.
      if (!session)
        throw new AppError(
          "Prints isn't connected yet, so this can't be stopped. Try again.",
          { code: "DISCONNECTED", retryable: true },
        );
      await withStopDeadline(() => session.cancelAttempt(run.reference));
      await forgetGeneration(run.connection.app.capabilities, run.reference);
    },
    onSuccess: (_result, run) => {
      removeRecord(run.recoveryKey, run.reference.requestId);
      commands.current.delete(run.reference.requestId);
      setFailures((previous) =>
        previous.filter((entry) => entry.requestId !== run.reference.requestId),
      );
    },
    onError: (cause, run) => {
      if (selected(run)) failRecovery(readFailureMessage(cause));
    },
    onSettled: (_result, _cause, run) => {
      if (active.current.get(run.reference.requestId) === run.controller)
        active.current.delete(run.reference.requestId);
    },
  });
  const running = useMutationState({
    filters: { mutationKey: key, status: "pending" },
    select: (mutation) =>
      Option.getOrNull(readReference(mutation.state.variables))?.reference
        .requestId,
  });
  const activeGenerations = new Set(running.filter((id) => id !== undefined));
  useEffect(() => {
    autoResumed.current.clear();
    setAdmissionError(null);
    setRecoveryError(null);
    commands.current.clear();
    stopping.current.clear();
    setFailures([]);
    const selectedRecoveryKey = queryKeys.of(
      app,
      "prints",
      "generation",
      "recovery",
    );
    const grants = app?.capabilities.subscribe(() => {
      queueMicrotask(() => {
        void client.resetQueries({
          queryKey: selectedRecoveryKey,
          exact: true,
        });
      });
    });
    const stop = () => {
      ticket.current += 1;
      for (const controller of active.current.values()) controller.abort();
      active.current.clear();
      void client.cancelQueries({ queryKey: selectedRecoveryKey });
    };
    const context = app?.context.subscribe((value) => {
      if (value.computerId !== computerId) stop();
    });
    const lifecycle = app?.lifecycle.subscribe((value) => {
      if (
        value === "disposing" ||
        value === "disposed" ||
        value === "disconnected"
      )
        stop();
    });
    return () => {
      context?.();
      lifecycle?.();
      grants?.();
      stop();
    };
  }, [app, computerId, connection, client]);
  /** Forget one failed run: its remembered command, its error and its record. */
  const dismissRun = (requestId: string) => {
    const command = commands.current.get(requestId);
    if (!command || active.current.has(requestId)) return;
    const controller = new AbortController();
    active.current.set(requestId, controller);
    discard.mutate({ ...command, controller, recoveryKey });
  };
  /** Start one admitted run; the caller has checked its Computer. */
  const begin = (
    command: Omit<Run, "controller" | "ticket" | "recoveryKey">,
  ) => {
    const id = command.reference.requestId;
    const controller = new AbortController();
    active.current.set(id, controller);
    commands.current.set(id, command);
    setFailures((previous) =>
      previous.filter((entry) => entry.requestId !== id),
    );
    setAdmissionError(null);
    setRecoveryError(null);
    ticket.current += 1;
    generate.mutate({
      ...command,
      controller,
      ticket: ticket.current,
      recoveryKey,
    });
  };
  const run = (command: Command & Pick<Run, "resumed" | "pressedAt">) => {
    const id = command.reference.requestId;
    if (active.current.has(id)) return false;
    if (!selected(command)) {
      failRecovery("Select the original Computer to retry this generation.");
      return false;
    }
    if (session?.computerId !== command.reference.computerId) {
      failRecovery("Media access is unavailable for the original Computer.");
      return false;
    }
    begin({ ...command, session });
    return true;
  };
  useEffect(() => {
    if (!connection || !session || !pending.isSuccess) return;
    for (const record of records) {
      const id = record.reference.requestId;
      if (
        (record.failure !== undefined && !mayStillArrive(record)) ||
        autoResumed.current.has(id) ||
        record.reference.computerId !== computerId
      )
        continue;
      const command = {
        connection,
        ...record,
        draft: draftFromInput(record.input),
      };
      // Prints closed between the save and the record of it. The same request
      // answers with what it was and cost.
      if (
        savedPaths.has(record.input.destination.path) &&
        session.computerId === computerId &&
        !active.current.has(id)
      ) {
        autoResumed.current.add(id);
        begin({ ...command, session, onWall: true });
        continue;
      }
      // Video, music and speech run on after Prints closes, once the host took
      // them. An image does not, and a request the host may never have seen
      // would start, and be paid for, now: that is the person's choice.
      const kind = modelFor(session.models, record.input.settings.model)?.kind;
      if (
        kind === undefined ||
        kind === "image" ||
        maybeUnsent(kind, record.started)
      )
        continue;
      if (run({ ...command, resumed: true })) autoResumed.current.add(id);
    }
  }, [connection, computerId, session, pending.isSuccess, records, savedPaths]);
  /**
   * `labels` are the label numbers of `draft.references`, as the prompt names
   * them; absent, `@image1` is the first reference.
   */
  const submit = async (
    draft: GenerationDraft,
    labels: readonly number[] = draft.references.map((_item, at) => at + 1),
    settled?: (record: GenerationRecord | null) => void,
  ) => {
    if (!connection?.app.capabilities.has(computerWriteFile) || !canGenerate)
      return false;
    if (folder.path === null) {
      folder.setEditing(true);
      return false;
    }
    const model = modelFor(models, draft.model);
    if (model === undefined) {
      refuseAdmission({
        kind: "error",
        mediaKind: null,
        message: "Choose a model from the list.",
      });
      return false;
    }
    if (model.audio?.mode === "speech" && !charactersReady) {
      callbacks.current.notifyFailure(
        "Saved characters have not loaded. Try again when they are available.",
      );
      return false;
    }
    // Naming references in the prompt makes every attachment a reference.
    const named = mentionedReferenceNumbers(draft.prompt).length > 0;
    const speech =
      model.audio?.mode === "speech"
        ? planSpeech({ prompt: draft.prompt, saved: characters })
        : null;
    const plan =
      model.kind === "audio"
        ? (speech ?? plainPlan(draft.prompt))
        : planCharacters({
            prompt: draft.prompt,
            saved: characters,
            references: draft.references,
            labels,
            wording: (merged) =>
              referenceWording(
                resolveReferenceRoles(merged, model, named),
                model,
              ),
            computerId,
            model: {
              label: model.label,
              maxReferences: model.input.maxReferences,
            },
          });
    if (plan.kind === "refused") {
      refuseAdmission({
        kind: "error",
        mediaKind: model.kind,
        message: plan.message,
      });
      return false;
    }
    // The typed prompt with the characters' references; the expanded prompt's
    // length is checked below, where the message can name what expanded it.
    const validationDraft = {
      ...draft,
      prompt: speech?.kind === "ready" ? speech.prompt : draft.prompt,
      references: resolveReferenceRoles(plan.references, model, named),
    };
    if (speech?.kind === "ready" && speech.voice)
      validationDraft.voice = speech.voice.voice;
    const invalid = validationMessage(validationDraft, model);
    if (invalid) {
      refuseAdmission({
        kind: "error",
        mediaKind: model.kind,
        message: invalid,
      });
      return false;
    }
    // A style block is for pictures; audio is sent as typed.
    const styleName = model.kind === "audio" ? undefined : draft.style;
    const style =
      styleName === undefined
        ? undefined
        : styles.find((entry) => entry.name === styleName);
    if (styleName !== undefined && style === undefined) {
      refuseAdmission({
        kind: "error",
        mediaKind: model.kind,
        message: `The "${styleName}" style no longer exists. Pick another or none.`,
      });
      return false;
    }
    const characterNames = plan.characters.map((entry) => entry.name);
    const composed = composePrompt(style?.text, plan.prompt);
    const tooLong = promptLengthMessage(
      composed,
      promptLimitFor(model),
      style?.name,
      characterNames,
    );
    if (tooLong !== undefined) {
      refuseAdmission({
        kind: "error",
        mediaKind: model.kind,
        message: tooLong,
      });
      return false;
    }
    if (!mediaCapability || !session) {
      setAdmissionError(null);
      return false;
    }
    const captured = connection;
    const id = captured.app.context.get().computerId;
    const admissionTicket = ticket.current;
    const resolved = {
      ...draft,
      prompt: composed,
      references: resolveReferenceRoles(plan.references, model, named),
      destination: generationDestinationFor(
        draft,
        folder.landingPath ?? folder.path,
        model,
      ),
    };
    if (speech?.kind === "ready" && speech.voice)
      resolved.voice = speech.voice.voice;
    let input = generationInputFor(resolved, model);
    let reference: MediaGenerationReference;
    try {
      if (
        model.video?.provider === "seedance" &&
        resolved.useVirtualAvatar === undefined &&
        resolved.references.length > 0 &&
        (await generatedReferenceDefault(
          client,
          captured.app,
          session.computerId,
          resolved.references,
        ))
      ) {
        resolved.useVirtualAvatar = true;
        input = generationInputFor(resolved, model);
      }
      const folderError = await folder.ensureCreated();
      if (folderError) {
        refuseAdmission({
          kind: "error",
          mediaKind: model.kind,
          message: folderError,
        });
        return false;
      }
      if (
        ticket.current !== admissionTicket ||
        current.current !== captured ||
        captured.app.context.get().computerId !== id
      )
        return false;
      const attempt = await session.createAttempt();
      reference = attempt.reference;
      attempt[Symbol.dispose]();
    } catch (cause) {
      if (
        ticket.current === admissionTicket &&
        current.current === captured &&
        captured.app.context.get().computerId === id
      ) {
        refuseAdmission({
          kind: "error",
          mediaKind: model.kind,
          ...describeGenerationError(cause),
        });
      }
      return false;
    }
    if (
      ticket.current !== admissionTicket ||
      current.current !== captured ||
      captured.app.context.get().computerId !== id
    )
      return false;
    return run({
      settled,
      connection: captured,
      reference,
      input,
      draft: resolved,
      // Stored in attach order, so a recalled prompt names the references
      // the way a fresh composer numbers them.
      typed: {
        prompt: relabelReferenceMentions(draft.prompt.trim(), (number) => {
          const at = labels.indexOf(number);
          return at < 0 ? undefined : at + 1;
        }),
        references: draft.references.length,
      },
      style: style?.name,
      characters: characterNames,
    });
  };
  /**
   * Start an image action on a print: one run, like any generation, that
   * saves a new print beside the source. Resolves to the
   * reason it could not start, or null once it has (a later failure shows on
   * the run's own tile).
   */
  const operate = async (
    source: OperationSource,
    operation: PrintOperation,
    megapixels?: number,
  ): Promise<string | null> => {
    if (!connection?.app.capabilities.has(computerWriteFile) || !canGenerate)
      return GENERATION_UNAVAILABLE_REASON;
    if (!session) return GENERATION_UNAVAILABLE_REASON;
    const model = operationModelFor(models, operation);
    if (model === undefined)
      return `${OPERATION_LABELS[operation]} is not available on this Computer.`;
    const refusal = operationRefusal(model, source);
    if (refusal !== undefined) return refusal;
    const captured = connection;
    const id = captured.app.context.get().computerId;
    if (source.computerId !== id)
      return "Select this print's Computer to edit it.";
    const admissionTicket = ticket.current;
    const { input, draft } = operationInputFor(model, source, megapixels);
    let reference: MediaGenerationReference;
    try {
      const attempt = await session.createAttempt();
      reference = attempt.reference;
      attempt[Symbol.dispose]();
    } catch (cause) {
      return describeGenerationError(cause).message;
    }
    if (
      ticket.current !== admissionTicket ||
      current.current !== captured ||
      captured.app.context.get().computerId !== id
    )
      return "The selected Computer changed. Try again.";
    run({
      connection: captured,
      reference,
      input,
      draft,
      typed: { prompt: input.settings.prompt, references: 1 },
      characters: [],
    });
    return null;
  };
  const latest = generate.variables;
  const attemptState: GenerationState | null =
    admissionError ??
    (activeGenerations.size > 0 && latest
      ? { kind: "pending", draft: latest.draft }
      : null);
  const state: GenerationState =
    attemptState ??
    (!connection || !mediaCapability || computerId === null
      ? { kind: "unavailable", reason: GENERATION_UNAVAILABLE_REASON }
      : modelsError
        ? { kind: "unavailable", reason: modelsError }
        : session
          ? { kind: "ready" }
          : { kind: "loading" });
  return {
    state,
    models,
    session,
    modelsLoading: modelQuery.isFetching,
    modelsError,
    modelsErrorAction: modelQuery.error
      ? describeAppError(modelQuery.error).action
      : undefined,
    canGenerate,
    mediaCapability,
    retryModels: () => {
      void modelQuery.refetch();
    },
    submit,
    operate,
    /** Stop the run whose tile sits at `path`; the others keep going. */
    stopPath: (path: string) => {
      for (const [id, command] of commands.current) {
        const controller = active.current.get(id);
        if (
          command.input.destination.path !== path ||
          !controller ||
          !session ||
          !activeGenerations.has(id)
        )
          continue;
        // Closing Prints only ends the waiting; Stop also tells the host.
        stopping.current.set(
          id,
          withStopDeadline(() => session.cancelAttempt(command.reference)).then(
            () => true,
            (failed: unknown) => {
              reportCatchFailure("stop-generation", failed);
              return false;
            },
          ),
        );
        controller.abort();
      }
    },
    activeGenerations,
    pendingGenerations: records,
    creditNotice: creditNotices.describe,
    refreshCreditNotices: creditNotices.refresh,
    recoveryError:
      recoveryError ??
      (pending.error ? describeAppError(pending.error).message : null),
    reportRecoveryError: (cause: unknown) => {
      failRecovery(describeAppError(cause).message);
    },
    hasMore: pending.hasNextPage,
    loadMore: () => {
      if (!pending.isFetching) void pending.fetchNextPage();
    },
    resume: (record: PendingGeneration) => {
      if (!connection || session?.computerId !== record.reference.computerId) {
        failRecovery("Select the original Computer to retry this generation.");
        return;
      }
      run({
        connection,
        ...record,
        // Without a recorded failure nobody knows how it ended: only check.
        pressedAt: record.failure === undefined ? undefined : Date.now(),
        draft: draftFromInput(record.input),
      });
    },
    discard: (record: PendingGeneration) => {
      if (!connection || active.current.has(record.reference.requestId)) return;
      const controller = new AbortController();
      active.current.set(record.reference.requestId, controller);
      discard.mutate({
        ...record,
        connection,
        controller,
        draft: draftFromInput(record.input),
        recoveryKey,
      });
    },
    failures: failures.map((failure) => {
      const record = creditRecords.find(
        (record) => record.reference.requestId === failure.requestId,
      );
      const credit =
        record === undefined ? undefined : creditNotices.describe(record);
      return {
        ...failure,
        credit,
        message:
          credit === undefined
            ? failure.message
            : [credit.message, credit.payerMessage].filter(Boolean).join(" "),
        action: credit === undefined ? failure.action : credit.action,
        key: `generation:${failure.requestId}`,
        retry:
          failure.retryable && commands.current.has(failure.requestId)
            ? () => {
                const command = commands.current.get(failure.requestId);
                if (command && selected(command))
                  run({ ...command, pressedAt: Date.now() });
              }
            : undefined,
        dismiss: () => {
          dismissRun(failure.requestId);
        },
      };
    }),
    /** Whether the failed run at `path` can be run again to any good. */
    canRetryPath: (path: string) =>
      failures.find((failure) => failure.path === path)?.retryable !== false,
    /** Retry the failed run whose tile sits at `path`. */
    retryPath: (path: string) => {
      for (const command of commands.current.values()) {
        if (command.input.destination.path !== path || !selected(command))
          continue;
        return run({ ...command, pressedAt: Date.now() });
      }
      return false;
    },
    /** What the run at `path` was asked for, so its failed tile says which print. */
    promptAt: (path: string) => {
      for (const command of commands.current.values())
        if (command.input.destination.path === path)
          return command.typed.prompt;
      return undefined;
    },
    dismissPath: (path: string) => {
      for (const [id, command] of commands.current)
        if (command.input.destination.path === path) dismissRun(id);
    },
  };
}
