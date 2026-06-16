import { StackFrame } from '../../model/stack-frame';

const NAMED = /^\s*at\s+(.+?)\s+\((.+):(\d+):(\d+)\)\s*$/;
const ANON = /^\s*at\s+(.+):(\d+):(\d+)\s*$/;

export function parseStack(stack: string): StackFrame[] {
  return stack.split('\n').flatMap((line): StackFrame[] => {
    const named = NAMED.exec(line);
    if (named) {
      const [, fn, file, lineStr, colStr] = named;
      if (file && lineStr && colStr) {
        return [fn
          ? { function: fn, file, line: Number(lineStr), column: Number(colStr) }
          : { file, line: Number(lineStr), column: Number(colStr) }];
      }
    }
    const anon = ANON.exec(line);
    if (anon) {
      const [, file, lineStr, colStr] = anon;
      if (file && lineStr && colStr) {
        return [{ file, line: Number(lineStr), column: Number(colStr) }];
      }
    }
    return [];
  });
}
