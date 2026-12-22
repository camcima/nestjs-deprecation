import 'reflect-metadata';
import { Deprecated, getDeprecationMetadata } from '../../src';

@Deprecated({ deprecatedAt: '2026-01-01' })
class LegacyController {
  @Deprecated({ deprecatedAt: '2026-07-01' })
  own() {
    return null;
  }

  inherited() {
    return null;
  }
}

class SuccessorController extends LegacyController {}

describe('getDeprecationMetadata', () => {
  it('prefers the method-level deprecation over the class-level one', () => {
    const metadata = getDeprecationMetadata(LegacyController.prototype.own, LegacyController);
    expect(metadata?.deprecatedAtIso).toBe('2026-07-01T00:00:00.000Z');
  });

  it('falls back to the class-level deprecation', () => {
    const metadata = getDeprecationMetadata(LegacyController.prototype.inherited, LegacyController);
    expect(metadata?.deprecatedAtIso).toBe('2026-01-01T00:00:00.000Z');
  });

  it('does not inherit a class-level deprecation from a base controller', () => {
    expect(
      getDeprecationMetadata(LegacyController.prototype.inherited, SuccessorController),
    ).toBeUndefined();
  });
});
