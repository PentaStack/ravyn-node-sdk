import { resolveConfig } from '../../src/config/resolve-config';

describe('resolveConfig release', () => {
  it('passes release through when present', () => {
    const config = resolveConfig({ dsn: 'https://k@i.io/1', release: '2.0.0' });

    expect(config.release).toBe('2.0.0');
  });

  it('omits release when the caller does not supply one', () => {
    const config = resolveConfig({ dsn: 'https://k@i.io/1' });

    expect('release' in config).toBe(false);
  });
});
