import { LogLevel } from '../../types/log-level';

const winstonLevelNames: Record<string, LogLevel> = {
  error: 'error',
  warn: 'warn',
  info: 'info',
  http: 'debug',
  verbose: 'debug',
  debug: 'debug',
  silly: 'trace',
};

export function levelFromWinstonName(name: string): LogLevel {
  return winstonLevelNames[name] ?? 'info';
}
