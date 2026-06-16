import { parseStack } from '../../../src/capture/errors/parse-stack';

describe('parseStack', () => {
  it('parses a named frame into a StackFrame with all fields', () => {
    const stack = 'Error: boom\n    at myFunction (src/foo.ts:10:5)';
    const [frame] = parseStack(stack);
    expect(frame).toEqual({ function: 'myFunction', file: 'src/foo.ts', line: 10, column: 5 });
  });

  it('parses an anonymous frame with no function field', () => {
    const stack = 'Error: boom\n    at src/foo.ts:20:3';
    const [frame] = parseStack(stack);
    expect(frame).toEqual({ file: 'src/foo.ts', line: 20, column: 3 });
    expect(frame).not.toHaveProperty('function');
  });

  it('parses a node:internal frame, treating the full specifier as file', () => {
    const stack = 'Error: boom\n    at node:internal/modules/cjs/loader:936:14';
    const [frame] = parseStack(stack);
    expect(frame).toEqual({ file: 'node:internal/modules/cjs/loader', line: 936, column: 14 });
  });

  it('skips header and malformed lines without throwing', () => {
    const stack = 'Error: boom\nnot a frame\n    at myFunction (src/foo.ts:1:1)';
    expect(() => parseStack(stack)).not.toThrow();
    const frames = parseStack(stack);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toEqual({ function: 'myFunction', file: 'src/foo.ts', line: 1, column: 1 });
  });

  it('returns an empty array for an empty string', () => {
    expect(parseStack('')).toEqual([]);
  });

  it('parses a multi-line V8 stack preserving frame order', () => {
    const stack = [
      'Error: boom',
      '    at myFunction (src/foo.ts:10:5)',
      '    at src/bar.ts:20:3',
      '    at node:internal/process/task_queues:140:5',
    ].join('\n');

    const frames = parseStack(stack);

    expect(frames).toHaveLength(3);
    expect(frames[0]).toEqual({ function: 'myFunction', file: 'src/foo.ts', line: 10, column: 5 });
    expect(frames[1]).toEqual({ file: 'src/bar.ts', line: 20, column: 3 });
    expect(frames[2]).toEqual({ file: 'node:internal/process/task_queues', line: 140, column: 5 });
  });
});
