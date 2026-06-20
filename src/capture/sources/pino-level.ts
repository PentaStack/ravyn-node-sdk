import { LogLevel } from '../../types/log-level';

export function levelFromPinoNumber(value: number): LogLevel {
  if (value >= 60) {
    return 'fatal';
  }
  if (value >= 50) {
    return 'error';
  }
  if (value >= 40) {
    return 'warn';
  }
  if (value >= 30) {
    return 'info';
  }
  if (value >= 20) {
    return 'debug';
  }
  return 'trace';
}
