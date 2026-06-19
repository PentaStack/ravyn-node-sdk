import { OptionsValidator } from './options-validator';
import { SdkOptions } from './options';

export function validateOptions(options: SdkOptions): void {
  new OptionsValidator()
    .validateSampling(options.sampling)
    .validateTransport(options.transport)
    .validateMetrics(options.metrics)
    .throwIfInvalid();
}
