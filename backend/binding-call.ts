import * as z from "zod";
import type { WhistleJsonValue } from "@fungi.computer/whistle";

const bindingNotGranted = z.object({ code: z.literal("binding_not_granted") });

/** Preserve binding failures; the one known admission refusal is App-domain data. */
export async function bindingCall(
  call: () => Promise<WhistleJsonValue>,
): Promise<WhistleJsonValue> {
  try {
    return await call();
  } catch (cause) {
    if (!bindingNotGranted.safeParse(cause).success) throw cause;
    return { error: "not_granted" };
  }
}
