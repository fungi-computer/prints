/** SQL owned here; execution order and conditions stay with the caller. */
export const methodPendingSchema = {
  createMethodGenerations: `CREATE TABLE IF NOT EXISTS method_generations (
    request_id TEXT PRIMARY KEY, actor_kind TEXT NOT NULL CHECK(actor_kind IN ('member','agent')),
    actor_id TEXT NOT NULL, computer_id TEXT NOT NULL, input_json TEXT NOT NULL, result_json TEXT
  ) STRICT`,
  createMethodGenerationSelections: `CREATE TABLE IF NOT EXISTS method_generation_selections (
    request_id TEXT PRIMARY KEY REFERENCES method_generations(request_id) ON DELETE CASCADE,
    caller_json TEXT NOT NULL, characters_json TEXT NOT NULL
  ) STRICT`,
};
