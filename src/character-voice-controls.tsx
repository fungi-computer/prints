import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@fungi.computer/caps/components/button";
import { failureMessage } from "@fungi.computer/agar/errors";
import { reportCatchFailure } from "./log-event.js";
import { notifyPrintsError } from "./prints-error-toast.js";

export type CharacterVoiceChoice = Readonly<{
  voice?: string | undefined;
  voiceLabel?: string | undefined;
  presetId?: string | undefined;
}>;
export type CharacterVoicePreview = Readonly<{
  presets: readonly Readonly<{ id: string; label: string }>[];
  disabled: boolean;
  writeLine: (
    character: Readonly<{ name: string; description: string }>,
    signal: AbortSignal,
  ) => Promise<string>;
  speak: (presetId: string, text: string) => Promise<File | null>;
}>;

/** Audition and choose catalog presets; only Save character keeps the selected voice. */
export function CharacterVoiceControls({
  character,
  preview,
  onChange,
}: {
  character: CharacterVoiceChoice &
    Readonly<{ name: string; description: string }>;
  preview: CharacterVoicePreview;
  onChange: (choice: CharacterVoiceChoice) => void;
}): React.JSX.Element {
  const [playing, setPlaying] = useState<string | null>(null);
  const [sample, setSample] = useState<Readonly<{
    key: string;
    text: string;
  }> | null>(null);
  const [audio, setAudio] = useState<Readonly<{
    url: string;
    label: string;
  }> | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const key = JSON.stringify([character.name, character.description]);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setPlaying(null);
    setAudio(null);
    return () => {
      controller.abort();
    };
  }, [key]);
  useEffect(
    () => () => {
      if (audio !== null) URL.revokeObjectURL(audio.url);
    },
    [audio],
  );
  const play = async (preset: Readonly<{ id: string; label: string }>) => {
    const controller = lifetime.current;
    if (!controller) return;
    setPlaying(preset.id);
    try {
      controller.signal.throwIfAborted();
      const text =
        sample?.key === key
          ? sample.text
          : await preview.writeLine(character, controller.signal);
      controller.signal.throwIfAborted();
      setSample({ key, text });
      const file = await preview.speak(preset.id, text);
      controller.signal.throwIfAborted();
      if (file === null) return;
      setAudio({ url: URL.createObjectURL(file), label: preset.label });
    } catch (cause) {
      if (!controller.signal.aborted) {
        reportCatchFailure("character-voice-preview", cause);
        notifyPrintsError(
          failureMessage("Could not play the AI voice", cause),
          "prints-character-voice",
        );
      }
    } finally {
      if (!controller.signal.aborted) setPlaying(null);
    }
  };
  return (
    <section className="flex flex-col gap-xs" aria-label="Character voice">
      <h3 className="text-sm font-medium">Voice</h3>
      <p className="text-xs">
        AI voices. A sample line is written from this character’s description.
        Samples use Team credit and are saved to your library.
      </p>
      {character.voiceLabel && !character.presetId ? (
        <p className="text-xs">Current AI voice: {character.voiceLabel}</p>
      ) : null}
      <div
        className="flex flex-wrap gap-xs"
        role="group"
        aria-label="Preset voices"
      >
        {preview.presets.map((preset) => (
          <span className="flex items-center gap-xs" key={preset.id}>
            <Button
              type="button"
              size="xs"
              variant={character.presetId === preset.id ? "primary" : "outline"}
              disabled={preview.disabled}
              onClick={() => {
                onChange({ presetId: preset.id, voiceLabel: preset.label });
              }}
            >
              {preset.label}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={`Play ${preset.label} AI voice`}
              disabled={
                preview.disabled ||
                playing !== null ||
                character.description.trim() === ""
              }
              onClick={() => {
                void play(preset);
              }}
            >
              <Play aria-hidden="true" size={12} />
              {playing === preset.id ? "Making sample…" : "Play"}
            </Button>
          </span>
        ))}
      </div>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={preview.disabled}
        onClick={() => {
          onChange({});
        }}
      >
        No voice
      </Button>
      {sample?.key === key ? (
        <p className="text-xs">Sample: “{sample.text}”</p>
      ) : null}
      {audio ? (
        <div className="flex flex-col gap-xs">
          <p className="text-xs">{audio.label} · AI voice</p>
          <audio
            controls
            autoPlay
            src={audio.url}
            aria-label={`${audio.label} AI voice sample`}
          />
        </div>
      ) : null}
    </section>
  );
}
