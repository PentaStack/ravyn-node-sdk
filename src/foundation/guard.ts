export function guard<T>(work: () => T, onFault?: (error: unknown) => void): T | undefined {
  try {
    return work();
  } catch (error) {
    onFault?.(error);
    return undefined;
  }
}

export async function guardAsync<T>(
  work: () => Promise<T>,
  onFault?: (error: unknown) => void
): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    onFault?.(error);
    return undefined;
  }
}
