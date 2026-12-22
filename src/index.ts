export { DEPRECATION_METADATA_KEY, DEPRECATION_MODULE_OPTIONS } from './deprecation.constants';
export type {
  DeprecatedCallEvent,
  DeprecatedCallListener,
  DeprecatedOptions,
  DeprecationMetadata,
  DeprecationModuleOptions,
  DeprecationOptionsFactory,
  LinkRelation,
} from './deprecation.interfaces';
export { getDeprecationMetadata } from './deprecation.metadata';
export { DeprecationInterceptor } from './deprecation.interceptor';
export { DeprecationModule } from './deprecation.module';
export type { DeprecationModuleAsyncOptions } from './deprecation.module';
export { Deprecated } from './deprecated.decorator';
