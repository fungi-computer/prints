import { isAudioPath } from "./audio-media.js";
import { isVideoPath } from "./local-images.js";
import type { AppRoot } from "@fungi.computer/agar";
import { appsOpen } from "@fungi.computer/agar/apps";
import { filesRole } from "@fungi.computer/agar/roles/files";
import { useComputerId } from "@fungi.computer/agar/react";
import {
  computerList,
  computerReadFile,
  computerWriteFile,
  listComputerFiles,
  readComputerFile,
} from "@fungi.computer/agar/computer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { decodeLocalMedia, type LocalImage } from "./local-images.js";
import type { GallerySlot } from "./gallery-slots.js";
import type { useMediaFolder } from "./media-folder.js";
import {
  compareLibraryEntries,
  uploadListingRequest,
  useMediaGallery,
  type GalleryArrangement,
} from "./media-gallery-query.js";
import { useComputerUploads } from "./use-computer-uploads.js";
import { listTakenPaths } from "./upload-path.js";
import { reportCatchFailure } from "./log-event.js";

export type MediaConnection = { app: AppRoot };
export type GallerySource =
  | { kind: "local"; file: File }
  | {
      kind: "computer";
      computerId: string;
      file: File;
      path: string;
      connection: MediaConnection;
      /** Display bytes only; action reads still ask for current originals. */
      savedCopy?: boolean;
    };

export type GalleryImage = LocalImage & { source: GallerySource };

function sourceKey(source: GallerySource): string {
  return source.kind === "computer"
    ? `${source.computerId}:${source.path}`
    : source.file.name;
}
function sameSource(a: GallerySource, b: GallerySource): boolean {
  return (
    sourceKey(a) === sourceKey(b) &&
    a.kind === b.kind &&
    (a.kind === "local" ||
      (b.kind === "computer" && a.connection === b.connection))
  );
}

/** Gallery identity survives replacement of the file bytes and blob URL. */
export function galleryImageKey(image: GalleryImage): string {
  return sourceKey(image.source);
}

/** Editing is an explicit viewer action, not a side effect of selecting a tile. */
export function openInInkcap(
  source: Extract<GallerySource, { kind: "computer" }>,
): Promise<void> {
  return source.connection.app.ui.openNavigation({
    computerId: source.computerId,
    path: source.path,
  });
}

/**
 * Whether the Team has an App for the files role, so "Open in Inkcap" is only
 * offered when the open can land. Unanswered or refused means not installed.
 */
export function useFilesEditorInstalled(app: AppRoot | null): boolean {
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    setInstalled(false);
    if (!app?.capabilities.has(appsOpen)) return;
    let current = true;
    app.capabilities
      .require(appsOpen)
      .role(filesRole)
      .then(
        (choice) => {
          if (current) setInstalled(choice !== null);
        },
        (cause: unknown) => {
          reportCatchFailure("files-editor-role", cause);
        },
      );
    return () => {
      current = false;
    };
  }, [app]);
  return installed;
}

export function useGalleryMedia(
  connection: MediaConnection | null,
  folder: ReturnType<typeof useMediaFolder>,
  arrangement?: GalleryArrangement,
) {
  const mediaDirectory = folder.landingPath;
  const computerId = useComputerId(connection?.app);
  const reads = useRef(new Set<AbortController>());
  const readGeneration = useRef(0);
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  const canBrowse = connection?.app.capabilities.has(computerList) === true;
  const canRead = connection?.app.capabilities.has(computerReadFile) === true;
  const canWrite = connection?.app.capabilities.has(computerWriteFile) === true;
  const gallery = useMediaGallery(connection, folder.source, arrangement);
  // The catalog owns membership; the preview owner only tracks its read token.
  const beginFileRead = useRef(gallery.beginFileRead);
  beginFileRead.current = gallery.beginFileRead;
  const readMembership = useRef(new WeakMap<File, () => boolean>());
  const [files, setFiles] = useState<GallerySource[]>([]);
  const [images, setImages] = useState<GalleryImage[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [gallerySlots, setGallerySlots] = useState<GallerySlot[]>([]);
  useEffect(() => {
    setGallerySlots([]);
  }, [connection]);
  const reserveSlot = (slot: GallerySlot) => {
    setGallerySlots((current) =>
      current.some((entry) => entry.key === slot.key)
        ? current.map((entry) => (entry.key === slot.key ? slot : entry))
        : [...current, slot],
    );
  };
  const [loading, setLoading] = useState(false);
  const galleryReadFailures = useMemo(
    () => [
      ...(gallery.error ? ["Could not refresh the Media gallery"] : []),
      ...gallery.failures,
    ],
    [gallery.error, gallery.failures],
  );
  const decodedSizes = useRef(
    new WeakMap<File, Promise<{ width: number; height: number }>>(),
  );
  useEffect(() => {
    setFiles((current) => {
      const kept = current.filter(
        (source) =>
          source.kind === "local" ||
          readMembership.current.get(source.file)?.() !== false,
      );
      return kept.length === current.length ? current : kept;
    });
  }, [gallery.catalogRevision, files]);
  const galleryFiles = useMemo(() => {
    if (!canRead || !canBrowse)
      return files.filter((source) => source.kind === "local");
    const listed: GallerySource[] = computerId
      ? gallery.files.map(({ file, path, savedCopy }) => ({
          kind: "computer",
          computerId,
          connection,
          file,
          path,
          savedCopy,
        }))
      : [];
    // Favorites is the Team's hearted prints and nothing else: a print made or
    // uploaded this session joins it only once it is favorited.
    if (folder.view.kind === "favorites") return listed;
    const added = files.filter(
      (source) =>
        source.kind === "local" ||
        (source.computerId === computerId &&
          source.connection === connection &&
          source.path.slice(0, source.path.lastIndexOf("/")) ===
            mediaDirectory?.replace(/\/$/, "")),
    );
    return [
      ...listed.filter(
        (entry) =>
          !added.some(
            (source) =>
              source.kind === "computer" &&
              entry.kind === "computer" &&
              source.path === entry.path,
          ),
      ),
      ...added,
    ];
  }, [
    connection,
    computerId,
    mediaDirectory,
    folder.view.kind,
    gallery.files,
    files,
    canRead,
    canBrowse,
  ]);
  // Decoded bytes may finish later than a navigation. Publish only this view's
  // identities immediately, while same-view refreshes keep their current image.
  const sourcesByKey = useMemo(
    () => new Map(galleryFiles.map((source) => [sourceKey(source), source])),
    [galleryFiles],
  );
  const currentImages = useMemo(
    () =>
      images.filter((image) => {
        const source = sourcesByKey.get(sourceKey(image.source));
        return source !== undefined && sameSource(source, image.source);
      }),
    [images, sourcesByKey],
  );
  const lastImages = useRef(new Map<string, GalleryImage>());
  lastImages.current = new Map(
    currentImages.map((image) => [sourceKey(image.source), image]),
  );
  const invalidateReads = useCallback(() => {
    readGeneration.current += 1;
    for (const reader of reads.current) reader.abort();
    reads.current.clear();
  }, []);
  useEffect(() => {
    if (!connection)
      return () => {
        invalidateReads();
      };
    const unsubscribe = connection.app.lifecycle.subscribe((state) => {
      if (
        state === "disconnected" ||
        state === "disposing" ||
        state === "disposed"
      )
        invalidateReads();
    });
    return () => {
      unsubscribe();
      invalidateReads();
    };
  }, [connection, invalidateReads]);
  // Cancel at the context boundary, before React commits the new selection.
  // UI snapshots belong to useComputerId; in-flight reads must stop immediately.
  useEffect(() => {
    if (!connection) return;
    return connection.app.context.subscribe((context) => {
      if (context.computerId !== computerId) invalidateReads();
    });
  }, [connection, computerId, invalidateReads]);
  useEffect(() => {
    setGallerySlots([]);
    setFiles((current) => current.filter((source) => source.kind === "local"));
  }, [computerId]);
  const addComputerFile = useCallback(
    async (
      path: string,
      selectedConnection: MediaConnection,
      selectedComputerId?: string,
    ) => {
      const capturedComputerId =
        selectedComputerId ?? selectedConnection.app.context.get().computerId;
      if (!capturedComputerId) {
        setFailed(["The selected Computer is unavailable"]);
        return;
      }
      if (connectionRef.current !== selectedConnection) {
        setFailed(["Computer selection changed"]);
        return;
      }
      if (
        selectedConnection.app.context.get().computerId !== capturedComputerId
      ) {
        setFailed(["Computer selection changed before the preview was loaded"]);
        return;
      }
      const captured = readGeneration.current;
      const belongsToCatalog = beginFileRead.current(path);
      const controller = new AbortController();
      reads.current.add(controller);
      try {
        const file = await readComputerFile(
          selectedConnection.app.capabilities,
          { path },
          {
            signal: controller.signal,
            resize:
              isVideoPath(path) || isAudioPath(path) || /\.svg$/i.test(path)
                ? undefined
                : { width: 512, format: "webp" },
          },
        );
        if (controller.signal.aborted || captured !== readGeneration.current)
          return;
        setGallerySlots((slots) =>
          slots.map((slot) =>
            slot.key === `${capturedComputerId}:${path}`
              ? { ...slot, previewFile: file }
              : slot,
          ),
        );
        readMembership.current.set(file, belongsToCatalog);
        setFiles((current) => [
          ...current.filter(
            (entry) =>
              entry.kind !== "computer" ||
              entry.path !== path ||
              entry.computerId !== capturedComputerId,
          ),
          {
            kind: "computer",
            computerId: capturedComputerId,
            file,
            path,
            connection: selectedConnection,
          },
        ]);
      } catch (cause) {
        if (!controller.signal.aborted) {
          reportCatchFailure("read-computer-file", cause);
          setFailed([`Could not read ${path}`]);
          setGallerySlots((slots) =>
            slots.map((slot) =>
              slot.key === `${capturedComputerId}:${path}`
                ? {
                    ...slot,
                    error: "Saved; preview unavailable. Retry loading it.",
                  }
                : slot,
            ),
          );
        }
      } finally {
        reads.current.delete(controller);
      }
    },
    [],
  );
  const retryFile = useCallback(
    (path: string) => {
      const added = files.find(
        (source) =>
          source.kind === "computer" &&
          source.connection === connection &&
          source.computerId === computerId &&
          source.path === path,
      );
      if (added?.kind === "computer")
        void addComputerFile(path, added.connection, added.computerId);
      else gallery.retryFile(path);
    },
    [files, connection, computerId, addComputerFile, gallery.retryFile],
  );

  const ownedUrls = useRef(new Set<string>());
  const displayedUrls = useRef(new Set<string>());
  // One object URL per File for as long as it is shown. A new URL for the same
  // File would make an open viewer reload its video every time the list changes.
  const urlByFile = useRef(new Map<File, string>());
  const fileByUrl = useRef(new Map<string, File>());
  const revokeUrl = useCallback((url: string) => {
    URL.revokeObjectURL(url);
    ownedUrls.current.delete(url);
    const file = fileByUrl.current.get(url);
    if (file) urlByFile.current.delete(file);
    fileByUrl.current.delete(url);
  }, []);
  const urlFor = useCallback((file: File) => {
    const url = urlByFile.current.get(file) ?? URL.createObjectURL(file);
    urlByFile.current.set(file, url);
    fileByUrl.current.set(url, file);
    ownedUrls.current.add(url);
    return url;
  }, []);
  useEffect(() => {
    let active = true;
    const published = new Set<string>();
    const decoded = new Map<number, GalleryImage>();
    const failures = new Set<string>();
    const selected = [...galleryFiles]
      .sort((a, b) =>
        compareLibraryEntries(
          {
            modifiedAt: a.file.lastModified,
            path: a.kind === "computer" ? a.path : a.file.name,
          },
          {
            modifiedAt: b.file.lastModified,
            path: b.kind === "computer" ? b.path : b.file.name,
          },
        ),
      )
      .map((source) => ({
        source,
        file: source.file,
        url: urlFor(source.file),
      }));
    selected.forEach(({ source }, index) => {
      const previous = lastImages.current.get(sourceKey(source));
      if (previous && sameSource(previous.source, source))
        decoded.set(index, previous);
    });
    // A URL chosen or kept above can be revoked before its image is published:
    // the pictures it displaces retire in the same commit that starts this run.
    const ready = () =>
      selected.flatMap((_, position) => {
        const image = decoded.get(position);
        if (!image) return [];
        if (ownedUrls.current.has(image.url)) return [image];
        const renewed = { ...image, url: urlFor(image.file) };
        decoded.set(position, renewed);
        published.add(renewed.url);
        return [renewed];
      });
    let pending = selected.length;
    setFailed(galleryReadFailures);
    setLoading(pending > 0);
    if (pending === 0) setImages([]);
    selected.forEach(({ file, url, source }, index) => {
      let dimensions = decodedSizes.current.get(file);
      if (!dimensions) {
        dimensions = (async () => {
          const decodingUrl = URL.createObjectURL(file);
          try {
            const { width, height } = await decodeLocalMedia(file, decodingUrl);
            return { width, height };
          } finally {
            URL.revokeObjectURL(decodingUrl);
          }
        })();
        decodedSizes.current.set(file, dimensions);
      }
      void dimensions
        .then((size) => {
          if (!active) return;
          decoded.set(index, { ...size, file, url, source });
          published.add(url);
          setImages(ready());
          setGallerySlots((slots) =>
            slots.map((slot) =>
              slot.previewFile === file
                ? {
                    ...slot,
                    resolved: true,
                    previewFile: undefined,
                    error: undefined,
                  }
                : slot,
            ),
          );
        })
        .catch((cause: unknown) => {
          if (!active) return;
          reportCatchFailure("decode-gallery-image", cause);
          revokeUrl(url);
          failures.add(file.name);
          setFailed([...galleryReadFailures, ...failures]);
          if (source.kind === "computer")
            setGallerySlots((slots) =>
              slots.map((slot) =>
                slot.key === `${source.computerId}:${source.path}`
                  ? { ...slot, error: "Could not decode the saved image." }
                  : slot,
              ),
            );
        })
        .finally(() => {
          pending -= 1;
          if (active && pending === 0) {
            setLoading(false);
            setImages(ready());
          }
        });
    });
    return () => {
      active = false;
      for (const { url } of selected)
        if (!published.has(url) && !displayedUrls.current.has(url))
          revokeUrl(url);
    };
  }, [galleryFiles, galleryReadFailures, revokeUrl, urlFor]);
  // Partial updates retain their displayed URLs; only displaced images retire.
  useEffect(() => {
    const next = new Set(images.map((image) => image.url));
    for (const url of displayedUrls.current) if (!next.has(url)) revokeUrl(url);
    displayedUrls.current = next;
  }, [images, revokeUrl]);
  useEffect(() => {
    const urls = ownedUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  const uploads = useComputerUploads(
    async (path, app, computerId) => {
      const current = connectionRef.current;
      const selected =
        current?.app === app && app.context.get().computerId === computerId
          ? current
          : null;
      if (selected) {
        await addComputerFile(path, selected, computerId);
      }
    },
    (upload) => {
      if (
        connectionRef.current?.app !== upload.app ||
        upload.app.context.get().computerId !== upload.computerId
      )
        return;
      reserveSlot({
        key: `${upload.computerId}:${upload.path}`,
        path: upload.path,
        computerId: upload.computerId,
        width: upload.width,
        height: upload.height,
        uploadId: upload.id,
      });
    },
  );
  useEffect(() => {
    const cancel = uploads.cancelAll;
    const unsubscribe = connection?.app.lifecycle.subscribe((state) => {
      if (
        state === "disposing" ||
        state === "disconnected" ||
        state === "disposed"
      )
        cancel();
    });
    return () => {
      unsubscribe?.();
      cancel();
    };
  }, [connection, uploads.cancelAll]);
  const uploadFiles = async (selected: readonly File[]) => {
    if (!connection || !canWrite || mediaDirectory === null) return;
    const captured = connection;
    const id = computerId;
    const error = await folder.ensureCreated();
    if (error) {
      setFailed([error]);
      return;
    }
    if (
      connectionRef.current !== captured ||
      captured.app.context.get().computerId !== id
    )
      return;
    // The loaded gallery page is only a window; the Computer's directory is
    // the truth about which names are free.
    let taken: ReadonlySet<string>;
    try {
      taken = await listTakenPaths(mediaDirectory, (offset) =>
        listComputerFiles(
          captured.app.capabilities,
          uploadListingRequest(mediaDirectory, offset),
        ),
      );
    } catch (cause) {
      reportCatchFailure("list-upload-destination", cause);
      setFailed(["Could not check the Computer folder. No upload was sent."]);
      return;
    }
    if (
      connectionRef.current !== captured ||
      captured.app.context.get().computerId !== id
    )
      return;
    uploads.add(selected, mediaDirectory, captured.app, taken);
  };
  return {
    images: currentImages,
    failed,
    loading,
    gallery,
    gallerySlots,
    canBrowse,
    canRead,
    canWrite,
    reserveSlot,
    addComputerFile,
    retryFile,
    uploads,
    uploadFiles,
    failSlot: (key: string, error: string) => {
      setGallerySlots((slots) =>
        slots.map((slot) => (slot.key === key ? { ...slot, error } : slot)),
      );
    },
    clearSlotError: (key: string) => {
      setGallerySlots((slots) =>
        slots.map((slot) =>
          slot.key === key ? { ...slot, error: undefined } : slot,
        ),
      );
    },
    removeSlot: (key: string) => {
      setGallerySlots((slots) => slots.filter((slot) => slot.key !== key));
    },
  };
}
