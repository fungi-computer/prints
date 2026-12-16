import * as z from "zod";
/** Stored output identity shared by the record owner and navigation receiver. */
export const printIdSchema = z.string().min(1).max(256);
