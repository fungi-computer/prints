import { useRef, useState } from "react";
import { Button } from "@fungi.computer/caps/components/button";
import { Field } from "@fungi.computer/caps/components/field";
import { Slider } from "@fungi.computer/caps/components/slider";
import type { Handle, Handles } from "./contract.js";

/** The square of floor the plan shows, in metres. */
export type Floor = Readonly<{ left: number; top: number; size: number }>;
const smallestFloor = 8;
const margin = 2;
const step = 0.25;
const arrows = new Map<string, readonly [number, number]>([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);

/** A square that holds every handle, with room to move them. */
export function floorAround(handles: Handles): Floor {
  const spots = Object.values(handles);
  const xs = spots.map(({ x }) => x);
  const zs = spots.map(({ z }) => z);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...zs), Math.max(...zs)];
  const size = Math.ceil(
    Math.max(
      smallestFloor,
      right - left + margin * 2,
      bottom - top + margin * 2,
    ),
  );
  return {
    left: (left + right - size) / 2,
    top: (top + bottom - size) / 2,
    size,
  };
}

const handleNamed = (handles: Handles, name: string) =>
  new Map(Object.entries(handles)).get(name);
const tidy = (metres: number) => Math.round(metres * 20) / 20;
const inAir = (handle: Handle): handle is Extract<Handle, { y: number }> =>
  "y" in handle;
const turn = (degrees: number) => ((Math.round(degrees) % 360) + 360) % 360;
/** `night-market gate` and `gateLeft` as a person would write them. */
const spoken = (name: string) => {
  const words = name
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replaceAll(/[_-]+/gu, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The scene from above: drag its named spots, or use the arrow keys. */
export function FloorPlan({
  handles,
  changes,
  disabled,
  onChange,
}: Readonly<{
  /** Every handle as it is now. */
  handles: Handles;
  /** Only what a person moved. */
  changes: Handles;
  disabled: boolean;
  onChange: (changes: Handles) => void;
}>) {
  const plan = useRef<HTMLDivElement>(null);
  const [floor] = useState(() => floorAround(handles));
  const [chosen, setChosen] = useState<string | null>(null);
  const drag = useRef<string | null>(null);
  // The scene answers a moment later; the plan shows a change at once.
  const shown: Handles = { ...handles, ...changes };
  const picked = chosen === null ? undefined : handleNamed(shown, chosen);

  const change = (name: string, next: Handle) => {
    if (!disabled) onChange({ ...changes, [name]: next });
  };
  const moveTo = (name: string, x: number, z: number) => {
    const now = handleNamed(shown, name);
    if (!now) return;
    const hold = (value: number, low: number) =>
      tidy(Math.min(low + floor.size, Math.max(low, value)));
    change(name, { ...now, x: hold(x, floor.left), z: hold(z, floor.top) });
  };
  return (
    <section className="prints-blockout-plan" aria-label="Move things">
      <div
        ref={plan}
        className="prints-blockout-floor"
        role="group"
        aria-label="The floor from above"
        style={{
          backgroundSize: `${String(100 / floor.size)}% ${String(100 / floor.size)}%`,
        }}
      >
        {Object.entries(shown).map(([name, handle], index) => (
          <button
            key={name}
            type="button"
            className="prints-blockout-handle"
            data-air={inAir(handle) || undefined}
            // Every other name goes above its dot, so neighbours stay legible.
            data-above={index % 2 === 1 || undefined}
            aria-pressed={chosen === name}
            aria-label={`${spoken(name)}. Arrow keys move it.`}
            disabled={disabled}
            style={{
              left: `${String(((handle.x - floor.left) / floor.size) * 100)}%`,
              top: `${String(((handle.z - floor.top) / floor.size) * 100)}%`,
            }}
            onClick={() => {
              setChosen(name);
            }}
            onKeyDown={(event) => {
              const way = arrows.get(event.key);
              if (!way) return;
              event.preventDefault();
              setChosen(name);
              const [x, z] = way;
              moveTo(name, handle.x + x * step, handle.z + z * step);
            }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = name;
              setChosen(name);
            }}
            onPointerMove={(event) => {
              const box = plan.current?.getBoundingClientRect();
              if (drag.current !== name || !box) return;
              moveTo(
                name,
                floor.left +
                  ((event.clientX - box.left) / box.width) * floor.size,
                floor.top +
                  ((event.clientY - box.top) / box.height) * floor.size,
              );
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
          >
            <span
              className="prints-blockout-mark"
              style={
                inAir(handle) || handle.facing === undefined
                  ? undefined
                  : { rotate: `${String(180 - handle.facing)}deg` }
              }
              data-faces={
                (!inAir(handle) && handle.facing !== undefined) || undefined
              }
            />
            <span className="prints-blockout-name">{spoken(name)}</span>
          </button>
        ))}
      </div>
      {chosen !== null && picked ? (
        <div className="prints-blockout-fields">
          {inAir(picked) ? (
            <Field
              label={`${spoken(chosen)}: height, ${picked.y.toFixed(1)} m`}
            >
              <Slider
                size="xs"
                min={0}
                max={8}
                step={0.1}
                value={picked.y}
                disabled={disabled}
                onChange={(event) => {
                  change(chosen, {
                    ...picked,
                    y: Number(event.currentTarget.value),
                  });
                }}
              />
            </Field>
          ) : picked.facing === undefined ? null : (
            <Field
              label={`${spoken(chosen)}: turned ${String(turn(picked.facing))}°`}
            >
              <Slider
                size="xs"
                min={0}
                max={355}
                step={5}
                value={turn(picked.facing)}
                disabled={disabled}
                onChange={(event) => {
                  change(chosen, {
                    ...picked,
                    facing: Number(event.currentTarget.value),
                  });
                }}
              />
            </Field>
          )}
        </div>
      ) : (
        <p className="prints-blockout-hint">
          Drag a dot to move it. Choose one to turn it.
        </p>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={disabled || Object.keys(changes).length === 0}
        onClick={() => {
          onChange({});
        }}
      >
        Put everything back
      </Button>
    </section>
  );
}
