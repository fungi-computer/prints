import { useMemo } from "react";
import { Download } from "lucide-react";
import type { AppRoot } from "@fungi.computer/agar";
import { AudioPlayer } from "@fungi.computer/caps/components/audio-player";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import {
  useAudioPlayerState,
  type AudioPlayerState,
  type AudioPlayerStore,
} from "@fungi.computer/caps/lib/audio-player";
import { reportWaveformFailure } from "./audio-media.js";
import type { GallerySource } from "./media-gallery.js";
import type { PrintTrack } from "./music-track.js";
import { usePrintDownload } from "./use-print-download.js";

const loadedTrack = (state: AudioPlayerState<PrintTrack>) => state.track;
const loadedBlob = (state: AudioPlayerState<PrintTrack>) => state.blob;

/** Download for the loaded track, through the same path as every print. */
function TrackDownload({
  player,
  app,
}: {
  player: AudioPlayerStore<PrintTrack>;
  app: AppRoot;
}) {
  const track = useAudioPlayerState(player, loadedTrack);
  const blob = useAudioPlayerState(player, loadedBlob);
  const source = useMemo<GallerySource | null>(
    () =>
      track === null || blob === null
        ? null
        : {
            kind: "computer",
            computerId: track.computerId,
            path: track.path,
            file: new File(
              [blob],
              track.path.split("/").at(-1) ?? "track.mp3",
              {
                type: "audio/mpeg",
              },
            ),
            connection: { app },
          },
    [app, blob, track],
  );
  const { start, title, disabled, busy } = usePrintDownload(source, app);
  return (
    <IconButton
      aria-busy={busy}
      aria-label="Download"
      disabled={disabled}
      icon={<Download />}
      iconSize="sm"
      title={title}
      onClick={start}
    />
  );
}

/** The lasting player under the composer, on every Prints view. */
export function MusicPlayerBar({
  player,
  app,
}: {
  player: AudioPlayerStore<PrintTrack>;
  app: AppRoot | null;
}): React.JSX.Element {
  return (
    <AudioPlayer
      download={app ? <TrackDownload app={app} player={player} /> : undefined}
      onWaveformFailure={reportWaveformFailure}
      player={player}
    />
  );
}
