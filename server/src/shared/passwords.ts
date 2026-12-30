import { hash, verify } from "@node-rs/argon2";

// OWASP's Argon2id baseline: 19 MiB, 2 passes, 1 lane. Tuned on the real server in phase 11.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const MAX_PARALLEL = 2;

let running = 0;
const waiting: (() => void)[] = [];

/** Hashing is deliberately slow, so a rush of sign-ins queues here instead of starving other requests. */
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

export const hashPassword = (password: string) => limited(() => hash(password, OPTIONS));

let decoy: Promise<string> | undefined;
/** Always does the full work, so timing does not reveal whether an employee ID exists. */
export async function checkPassword(storedHash: string | undefined, password: string) {
  decoy ??= hashPassword("no-account-has-this-password");
  const target = storedHash ?? (await decoy);
  const matches = await limited(() => verify(target, password));
  return storedHash !== undefined && matches;
}
