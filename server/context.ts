// What every authenticated request carries: set by `requireSession` in auth.ts.
import type { Sql } from "./db.ts";
import type { Person } from "./api-types.ts";

export type AppEnv = {
  Variables: {
    org: string;
    person: Person;
    db: Sql;
  };
};
