/** The catalog's display name, without the label's description. */
export function modelName(model: Readonly<{ label: string }>): string {
  return model.label.split(" — ")[0] ?? model.label;
}
