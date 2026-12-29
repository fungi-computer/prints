import { Pause, Play, X } from "lucide-react";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { reportClipFailure } from "./audio-media.js";
import { useAudioPlayback } from "@fungi.computer/caps/lib/audio-playback";
import { formatDuration } from "@fungi.computer/caps/lib/audio-waveform";

/**
 * An audio reference in the attachment tray. It is the image reference's
 * squircle at the same size, carrying a play key and, where an image carries
 * its `@image` number, the clip's length, with the same remove key.
 */
export function AudioReferenceChip({
  name,
  url,
  durationSeconds,
  onRemove,
}: {
  /** Filename, shown as the tooltip and in the accessible names. */
  name: string;
  /** Where the clip can be read for playback. */
  url: string;
  durationSeconds: number;
  onRemove: () => void;
}): React.JSX.Element {
  const playback = useAudioPlayback(url, reportClipFailure);
  return (
    <div className="prints-reference-tile" data-audio-reference title={name}>
      <IconButton
        aria-label={`${playback.playing ? "Pause" : "Play"} ${name}`}
        className="prints-audio-play"
        icon={playback.playing ? <Pause /> : <Play />}
        iconSize="sm"
        size="xs"
        variant="accent"
        onClick={playback.toggle}
      />
      {playback.progress > 0 ? (
        <span aria-hidden="true" className="prints-audio-face-progress">
          <span style={{ width: `${String(playback.progress * 100)}%` }} />
        </span>
      ) : null}
      <span className="prints-reference-label" data-reference-label>
        {formatDuration(durationSeconds)}
      </span>
      <IconButton
        icon={<X />}
        className="prints-reference-remove"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
      />
    </div>
  );
}
