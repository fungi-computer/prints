/** A file or folder the Computer moved, by absolute path. */
export type MovedPath = Readonly<{ from: string; to: string }>;

/**
 * SQL that rewrites a column holding a moved path or anything beneath a moved
 * folder. Binds: to, from, from, from, from, then the scope's own.
 */
export const rewritePath = (table: string, scope: string, column = "path") =>
  `UPDATE ${table} SET ${column} = ? || substr(${column}, length(?) + 1) WHERE (${column} = ? OR substr(${column}, 1, length(?) + 1) = ? || '/') ${scope}`;
