import { ConsoleMethod } from '../constants/console-method-levels';

export type ConsoleMethods = Record<
  ConsoleMethod,
  (...parts: unknown[]) => void
>;
