import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { mediaGeneration } from "@fungi.computer/agar";
import { failureMessage } from "@fungi.computer/agar/errors";
import { queryKeys } from "@fungi.computer/agar/query";
import { Button } from "@fungi.computer/caps/components/button";
import { ConfirmAction } from "@fungi.computer/caps/components/confirm-action";
import { Field } from "@fungi.computer/caps/components/field";
import { Input } from "@fungi.computer/caps/components/input";
import { Loader } from "@fungi.computer/caps/components/loader";
import { Select } from "@fungi.computer/caps/components/select";
import { Switch } from "@fungi.computer/caps/components/switch";
import { Textarea } from "@fungi.computer/caps/components/textarea";
import {
  deleteShot,
  namedCharacters,
  readShot,
  saveShot,
  whyNoClip,
  type EpisodeHost,
  type Shot,
  type ShotSettings,
} from "./episode-client.js";
import { episodeIds } from "./episode-ids.js";
import type { MediaModel } from "./generation-model.js";
import { mediaModelsQuery } from "./media-queries.js";
import { mentionNames } from "./prompt-characters.js";
import { PromptStyleSelect } from "./prompt-style-controls.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import { usePromptCharacters } from "./use-prompt-characters.js";
import { usePromptStyles } from "./use-prompt-styles.js";

const newSeconds = 5;

type VideoModel = MediaModel & { video: NonNullable<MediaModel["video"]> };
const isVideo = (model: MediaModel): model is VideoModel =>
  model.video !== null;

const sizeValue = (size: { resolution?: string; aspectRatio?: string }) =>
  size.resolution === undefined && size.aspectRatio === undefined
    ? ""
    : `${size.resolution ?? ""} ${size.aspectRatio ?? ""}`;

/** The video models this Computer may use, and why there are none to offer. */
function useVideoModels(host: EpisodeHost) {
  const query = useQuery(mediaModelsQuery(host.app));
  return {
    models: (query.data?.models ?? []).filter(isVideo),
    loading: query.isLoading,
    unavailable: !host.app.capabilities.has(mediaGeneration)
      ? "Video models are not available to Prints here."
      : query.error
        ? failureMessage("Video models could not load", query.error)
        : null,
  };
}

/** A shot's settings on another model: what that model cannot take is dropped. */
function onModel(settings: ShotSettings, model: VideoModel): ShotSettings {
  const next: ShotSettings = {
    ...settings,
    model: model.id,
    durationSeconds: Math.min(
      model.video.maxSeconds,
      Math.max(model.video.minSeconds, settings.durationSeconds),
    ),
  };
  if (
    !model.video.formats.some(
      (format) => sizeValue(format) === sizeValue(settings),
    )
  ) {
    delete next.resolution;
    delete next.aspectRatio;
  }
  if (!model.video.supportsAudio) delete next.generateAudio;
  return next;
}

/** One shot's name, prompt and settings; absent `shot` adds one. */
function ShotFields({
  host,
  episodeId,
  shot,
  start,
  onDone,
  onDeleted,
}: Readonly<{
  host: EpisodeHost;
  episodeId: string;
  shot: Shot | null;
  /** What a new shot starts from: the settings of the shot before it. */
  start: Shot | null;
  onDone: () => void;
  onDeleted: () => void;
}>) {
  const catalog = useVideoModels(host);
  const styles = usePromptStyles(host.app);
  const characters = usePromptCharacters(host.app);
  const [shotId] = useState(() => shot?.shotId ?? episodeIds.shot.generate());
  const from = shot ?? start;
  const latest = shot?.takes[0];
  const [name, setName] = useState(shot?.name ?? "");
  const [style, setStyle] = useState(from?.style);
  const [settings, setSettings] = useState<ShotSettings>(() => {
    if (shot !== null)
      return {
        ...shot.settings,
        prompt: mentionNames(shot.settings.prompt, shot.characters ?? []),
      };
    // A new shot keeps the look of the last one, not its words or pictures.
    return {
      model: from?.settings.model ?? "",
      prompt: "",
      durationSeconds: from?.settings.durationSeconds ?? newSeconds,
      resolution: from?.settings.resolution,
      aspectRatio: from?.settings.aspectRatio,
      generateAudio: from?.settings.generateAudio,
    };
  });
  const fields = JSON.stringify([name, style, settings]);
  const [opened] = useState(fields);
  const change = (next: Partial<ShotSettings>) => {
    setSettings((current) => ({ ...current, ...next }));
  };
  const chosen =
    catalog.models.find((model) => model.id === settings.model) ??
    (settings.model === "" ? catalog.models.at(0) : undefined);
  const effective =
    settings.model === "" && chosen ? onModel(settings, chosen) : settings;
  const save = useMutation({
    mutationFn: () =>
      saveShot(host, {
        shotId,
        ...(shot === null ? { episodeId } : { revision: shot.revision }),
        name: name.trim(),
        style,
        characters: characters.ready
          ? namedCharacters(effective.prompt, characters.characters)
          : (shot?.characters ?? []),
        settings: effective,
      }),
    onSuccess: onDone,
    onError: (cause) => {
      notifyPrintsError(
        failureMessage("Couldn't save the shot", cause),
        "prints-episodes",
      );
    },
  });
  const missing =
    name.trim() === ""
      ? "Name the shot."
      : effective.prompt.trim() === ""
        ? "Describe what happens in it."
        : effective.model === ""
          ? (catalog.unavailable ?? "Choose a video model.")
          : null;
  const seconds = chosen
    ? Array.from(
        { length: chosen.video.maxSeconds - chosen.video.minSeconds + 1 },
        (_unused, index) => chosen.video.minSeconds + index,
      )
    : [];
  return (
    <form
      className="prints-shot-form"
      aria-label={shot === null ? "New shot" : "Shot"}
      onKeyDown={(event) => {
        // Leaves as Cancel does, unless something inside took the key or
        // there are edits to lose.
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (fields === opened) onDone();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (missing === null && !save.isPending) save.mutate();
      }}
    >
      {latest?.status === "refused" || latest?.status === "failed" ? (
        <p role="status" className="prints-shot-note">
          <b>{latest.status === "refused" ? "Refused. " : "Failed. "}</b>
          {whyNoClip(latest.status, latest.message)}
        </p>
      ) : null}
      <Field label="Name">
        <Input
          className="input-sm"
          autoFocus
          maxLength={80}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </Field>
      <Field label="Prompt">
        <Textarea
          rows={5}
          maxLength={2048}
          value={effective.prompt}
          placeholder="What happens. Name saved characters with @."
          onChange={(event) => {
            change({ prompt: event.target.value });
          }}
        />
      </Field>
      <div className="prints-shot-choices">
        <Field label="Model" description={catalog.unavailable}>
          <Select
            className="select-sm"
            value={effective.model}
            onChange={(event) => {
              const model = catalog.models.find(
                (entry) => entry.id === event.currentTarget.value,
              );
              if (model) setSettings(onModel(effective, model));
            }}
          >
            {chosen ? null : (
              <option value={effective.model}>
                {effective.model === ""
                  ? catalog.loading
                    ? "Loading models…"
                    : "No video model"
                  : effective.model}
              </option>
            )}
            {catalog.models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Length">
          <Select
            className="select-sm"
            value={String(effective.durationSeconds)}
            onChange={(event) => {
              change({
                ...effective,
                durationSeconds: Number(event.currentTarget.value),
              });
            }}
          >
            {seconds.includes(effective.durationSeconds) ? null : (
              <option value={effective.durationSeconds}>
                {effective.durationSeconds} seconds
              </option>
            )}
            {seconds.map((value) => (
              <option key={value} value={value}>
                {value} seconds
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Size">
          <Select
            className="select-sm"
            value={sizeValue(effective)}
            onChange={(event) => {
              const format = chosen?.video.formats.find(
                (entry) => sizeValue(entry) === event.currentTarget.value,
              );
              change({
                ...effective,
                resolution: format?.resolution,
                aspectRatio: format?.aspectRatio,
              });
            }}
          >
            <option value="">Model's own</option>
            {chosen?.video.formats.map((format) => (
              <option key={sizeValue(format)} value={sizeValue(format)}>
                {format.resolution} · {format.aspectRatio}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Style">
          <PromptStyleSelect
            styles={styles.styles}
            selected={style}
            disabled={false}
            onSelect={setStyle}
          />
        </Field>
      </div>
      {chosen?.video.supportsAudio ? (
        <Field label="Sound" orientation="inline">
          <Switch
            checked={effective.generateAudio !== false}
            onCheckedChange={(checked) => {
              change({ ...effective, generateAudio: checked });
            }}
          />
        </Field>
      ) : null}
      <p className="prints-shot-note">
        {missing ?? "Saving a shot makes nothing and costs nothing."}
      </p>
      <div className="prints-shot-actions">
        <Button
          type="submit"
          size="sm"
          disabled={missing !== null || save.isPending}
        >
          {shot === null ? "Add shot" : "Save shot"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {shot === null ? null : (
          <ConfirmAction
            label="Delete shot"
            confirmLabel="Hold to delete. Its clips stay."
            mode="hold"
            size="sm"
            variant="ghost"
            onConfirm={async () => {
              await deleteShot(host, shot.shotId);
              onDeleted();
            }}
            onError={(cause) => {
              notifyPrintsError(
                failureMessage("Couldn't delete the shot", cause),
                "prints-episodes",
              );
            }}
          />
        )}
      </div>
    </form>
  );
}

/** Read the shot to change, or the one a new shot copies, then show its form. */
export function ShotForm({
  host,
  episodeId,
  shotId,
  previousShotId,
  onDone,
  onDeleted,
}: Readonly<{
  host: EpisodeHost;
  episodeId: string;
  /** Absent adds a shot. */
  shotId: string | undefined;
  previousShotId: string | undefined;
  onDone: () => void;
  onDeleted: () => void;
}>) {
  const wanted = shotId ?? previousShotId;
  const query = useQuery({
    queryKey: queryKeys.of(
      host.app,
      "prints",
      "shot",
      host.computerId,
      wanted ?? null,
    ),
    queryFn: () => readShot(host, wanted ?? ""),
    enabled: wanted !== undefined,
    // The form holds what was read when it opened.
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (query.error && shotId !== undefined)
    return (
      <p role="alert" className="prints-shot-note">
        {failureMessage("Couldn't load the shot", query.error)}
      </p>
    );
  if (wanted !== undefined && query.isPending)
    return <Loader label="Loading the shot" />;
  return (
    <ShotFields
      key={shotId ?? "new"}
      host={host}
      episodeId={episodeId}
      shot={shotId === undefined ? null : (query.data ?? null)}
      start={query.data ?? null}
      onDone={onDone}
      onDeleted={onDeleted}
    />
  );
}
