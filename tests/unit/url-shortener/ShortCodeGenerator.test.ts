import { ShortCodeGenerator } from '../../../src/url-shortener/services/ShortCodeGenerator';

describe('ShortCodeGenerator', () => {
  let generator: ShortCodeGenerator;

  beforeEach(() => {
    generator = new ShortCodeGenerator(7);
  });

  it('generates a code of the specified length', () => {
    expect(generator.generate()).toHaveLength(7);
  });

  it('generates unique codes across multiple calls', () => {
    const codes = new Set(Array.from({ length: 1000 }, () => generator.generate()));
    // With 3.5T possible codes, 1000 should all be unique
    expect(codes.size).toBe(1000);
  });

  it('generates only base62 characters', () => {
    const BASE62 = /^[0-9A-Za-z]+$/;
    for (let i = 0; i < 100; i++) {
      expect(generator.generate()).toMatch(BASE62);
    }
  });

  describe('isValidAlias', () => {
    it('accepts valid alphanumeric aliases', () => {
      expect(ShortCodeGenerator.isValidAlias('my-link')).toBe(true);
      expect(ShortCodeGenerator.isValidAlias('abc')).toBe(true);
      expect(ShortCodeGenerator.isValidAlias('link123')).toBe(true);
    });

    it('rejects aliases shorter than 3 characters', () => {
      expect(ShortCodeGenerator.isValidAlias('ab')).toBe(false);
    });

    it('rejects aliases longer than 50 characters', () => {
      expect(ShortCodeGenerator.isValidAlias('a'.repeat(51))).toBe(false);
    });

    it('rejects aliases with spaces or special characters', () => {
      expect(ShortCodeGenerator.isValidAlias('bad alias')).toBe(false);
      expect(ShortCodeGenerator.isValidAlias('bad_alias')).toBe(false);
      expect(ShortCodeGenerator.isValidAlias('bad.alias')).toBe(false);
    });
  });
});
