import { SystemRandomness } from '../../src/foundation/system-randomness';

describe('SystemRandomness.bytes', () => {
  it('returns a Buffer of the requested length', () => {
    const randomness = new SystemRandomness();

    const buffer = randomness.bytes(16);

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer).toHaveLength(16);
  });

  it('produces a hex string of twice the byte length', () => {
    const randomness = new SystemRandomness();

    expect(randomness.bytes(8).toString('hex')).toHaveLength(16);
  });
});
