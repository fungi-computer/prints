import type { AppRoot } from "@fungi.computer/agar";
import { failureMessage } from "@fungi.computer/agar/errors";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notifyPrintsError } from "./prints-error-toast.js";
import { printsKeys, promptCharactersQuery } from "./media-queries.js";
import type { PromptCharacter } from "./prompt-characters.js";

type Edited = Readonly<{
  id?: number | undefined;
  name: string;
  description: string;
  references: readonly { path: string }[];
  voice?: string | undefined;
  presetId?: string | undefined;
}>;

/** The saved characters, plus create/rename/delete that keep the list fresh. */
export function usePromptCharacters(app: AppRoot | null) {
  const client = useQueryClient();
  const query = useQuery(promptCharactersQuery(app));
  const write = <Variables>(
    run: (
      owner: AppRoot,
      computerId: string,
      variables: Variables,
      mutations: typeof import("./prompt-character-mutations.js"),
    ) => Promise<{ readonly characters: readonly PromptCharacter[] }>,
  ) => ({
    mutationFn: async (variables: Variables) => {
      const computerId = app?.context.get().computerId;
      if (!app || !computerId) throw new Error("No Computer selected");
      const mutations = await import("./prompt-character-mutations.js");
      if (app.context.get().computerId !== computerId)
        throw new Error(
          "Computer selection changed before the character was saved",
        );
      return run(app, computerId, variables, mutations);
    },
    onSuccess: (data: { readonly characters: readonly PromptCharacter[] }) => {
      client.setQueryData(printsKeys.characters(app), data);
    },
  });
  const save = useMutation(
    write(
      async (
        owner,
        computerId,
        character: Edited,
        { keepCharacterVoice, saveCharacter },
      ) => {
        const { presetId, ...edited } = character;
        const selected =
          presetId === undefined
            ? undefined
            : await keepCharacterVoice(
                owner.capabilities,
                computerId,
                presetId,
              );
        if (owner.context.get().computerId !== computerId)
          throw new Error(
            "Computer selection changed before the character was saved",
          );
        const data = { ...edited };
        if (selected) data.voice = selected.voice;
        return saveCharacter(owner.capabilities, computerId, data);
      },
    ),
  );
  const remove = useMutation(
    write((owner, computerId, id: number, { deleteCharacter }) =>
      deleteCharacter(owner.capabilities, computerId, id),
    ),
  );
  return {
    characters: query.data?.characters ?? [],
    ready: query.isSuccess,
    error: query.error
      ? failureMessage("Could not load characters", query.error)
      : null,
    busy: save.isPending || remove.isPending,
    save: (character: Edited, done: () => void) => {
      save.mutate(character, {
        onError: (cause) => {
          notifyPrintsError(
            failureMessage("The character could not be saved", cause),
            "prints-character-save",
          );
        },
        onSuccess: done,
      });
    },
    remove: (id: number, done: () => void) => {
      remove.mutate(id, {
        onSuccess: done,
        onError: (cause) => {
          notifyPrintsError(
            failureMessage("The character could not be deleted", cause),
            "prints-character-delete",
          );
        },
      });
    },
  };
}
