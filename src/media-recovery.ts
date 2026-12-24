import {
  completeGenerationRequestSchema,
  type CompleteGenerationRequest,
} from "./media-completion-contract.js";
import { callMemberMethod, memberMethods } from "./member-methods.js";
import { AppError, type CapabilityDirectory } from "@fungi.computer/agar";
import type { MediaGenerationReference } from "@fungi.computer/agar/media";
import * as Schema from "effect/Schema";
import {
  GenerationLimitError,
  generationLimitRefusalSchema,
} from "./generation-limit.js";
import {
  type GenerationFailure,
  normalizePendingGeneration,
  generationSuccessorSchema,
  pendingGenerationSchema,
  type PendingGeneration,
} from "./media-recovery-contract.js";

/** Remember a command, or learn which request already took its place. */
export async function rememberGeneration(
  capabilities: CapabilityDirectory,
  record: PendingGeneration,
): Promise<
  | Readonly<{ record: PendingGeneration }>
  | Schema.Schema.Type<typeof generationSuccessorSchema>
> {
  const expectedWire = Schema.decodeUnknownSync(pendingGenerationSchema, {
    onExcessProperty: "error",
  })(record);
  const expected = normalizePendingGeneration(expectedWire);
  const answer = Schema.decodeUnknownSync(
    Schema.Union([
      pendingGenerationSchema,
      generationSuccessorSchema,
      generationLimitRefusalSchema,
    ]),
    { onExcessProperty: "error" },
  )(
    await callMemberMethod(
      capabilities,
      memberMethods.rememberGeneration,
      JSON.stringify({
        record: expected,
      }),
    ),
  );
  if ("error" in answer) throw new GenerationLimitError(answer.message);
  if ("successor" in answer) return answer;
  const confirmedWire = answer;
  const confirmed = normalizePendingGeneration(confirmedWire);
  // A request the host already took stays marked; nothing else may differ.
  if (
    JSON.stringify({ ...confirmed, started: undefined }) !==
    JSON.stringify({ ...expected, started: undefined })
  )
    throw new AppError(
      "Prints did not confirm the original generation command",
      { code: "PROTOCOL", retryable: false },
    );
  return { record: confirmed };
}

/** Replace a request that is over; every caller gets the same successor. */
export async function replaceGeneration(
  capabilities: CapabilityDirectory,
  reference: MediaGenerationReference,
  successor: MediaGenerationReference,
): Promise<Schema.Schema.Type<typeof generationSuccessorSchema>> {
  return Schema.decodeUnknownSync(generationSuccessorSchema, {
    onExcessProperty: "error",
  })(
    await callMemberMethod(
      capabilities,
      memberMethods.replaceGeneration,
      JSON.stringify({ reference, successor }),
    ),
  );
}

/** Record that the host took this request, so a later opening may collect it. */
export async function startGeneration(
  capabilities: CapabilityDirectory,
  reference: MediaGenerationReference,
) {
  Schema.decodeUnknownSync(Schema.Struct({ started: Schema.Boolean }))(
    await callMemberMethod(
      capabilities,
      memberMethods.startGeneration,
      JSON.stringify({ reference }),
    ),
  );
}

/** Record why a remembered generation failed, so the reason survives a reload. */
export async function failGeneration(
  capabilities: CapabilityDirectory,
  reference: MediaGenerationReference,
  failure: GenerationFailure,
) {
  Schema.decodeUnknownSync(pendingGenerationSchema, {
    onExcessProperty: "error",
  })(
    await callMemberMethod(
      capabilities,
      memberMethods.failGeneration,
      JSON.stringify({
        reference,
        failure,
      }),
    ),
  );
}

export async function forgetGeneration(
  capabilities: CapabilityDirectory,
  reference: MediaGenerationReference,
) {
  Schema.decodeUnknownSync(Schema.Struct({ removed: Schema.Boolean }))(
    await callMemberMethod(
      capabilities,
      memberMethods.forgetGeneration,
      JSON.stringify({
        reference,
      }),
    ),
  );
}

export async function listGenerations(
  capabilities: CapabilityDirectory,
  after: string | null = null,
) {
  const page = Schema.decodeUnknownSync(
    Schema.Struct({
      records: Schema.Array(pendingGenerationSchema),
      next: Schema.NullOr(Schema.String),
    }),
    { onExcessProperty: "error" },
  )(
    await callMemberMethod(
      capabilities,
      memberMethods.listGenerations,
      JSON.stringify({
        after,
      }),
    ),
  );
  return {
    records: page.records.map(normalizePendingGeneration),
    next: page.next,
  };
}

export async function completeGeneration(
  capabilities: CapabilityDirectory,
  reference: MediaGenerationReference,
  result: CompleteGenerationRequest["result"],
) {
  const request = Schema.decodeUnknownSync(completeGenerationRequestSchema, {
    onExcessProperty: "error",
  })({ reference, result });
  // The backend returns a PrintRecord; completion only consumes its identity.
  const confirmed = Schema.decodeUnknownSync(
    Schema.Struct({
      printId: Schema.String,
      computerId: Schema.String,
    }),
  )(
    await callMemberMethod(
      capabilities,
      memberMethods.completeGeneration,
      JSON.stringify(request),
    ),
  );
  if (
    confirmed.printId !== reference.requestId ||
    confirmed.computerId !== reference.computerId
  )
    throw new AppError("Prints did not confirm the saved generation", {
      code: "PROTOCOL",
      retryable: false,
    });
}
