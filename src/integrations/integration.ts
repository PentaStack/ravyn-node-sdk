import { Sdk } from '../sdk';

export interface Integration {
  readonly name: string;
  setup(sdk: Sdk): void;
  teardown(): void;
}
