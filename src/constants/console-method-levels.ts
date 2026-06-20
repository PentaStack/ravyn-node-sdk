import { LogLevel } from '../types/log-level';

export type ConsoleMethod =
  | 'debug'
  | 'log'
  | 'info'
  | 'warn'
  | 'error'
  | 'trace';

export const consoleMethodLevels: Record<ConsoleMethod, LogLevel> = {
  debug: 'debug',
  log: 'info',
  info: 'info',
  warn: 'warn',
  error: 'error',
  trace: 'trace',
};

export const consoleMethods: ConsoleMethod[] = [
  'debug',
  'log',
  'info',
  'warn',
  'error',
  'trace',
];
