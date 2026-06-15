export function guard<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined;
  }
}

export async function guardAsync<T>(
  work: () => Promise<T>
): Promise<T | undefined> {
  try {
    return await work();
  } catch {
    return undefined;
  }
}
