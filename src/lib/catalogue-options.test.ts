import { describe, expect, it } from 'vitest';
import { parseProductVariantOptions } from './catalogue-options';

describe('product variant options', () => {
  it('normalizes a bounded colour and size option object', () => {
    expect(parseProductVariantOptions('{" Size ":" Large ","Colour":"Blue"}')).toEqual({
      Colour: 'Blue',
      Size: 'Large'
    });
  });

  it('treats blank input as the default variant', () => {
    expect(parseProductVariantOptions('')).toEqual({});
  });

  it('rejects arrays, malformed JSON, too many options and duplicate names', () => {
    expect(parseProductVariantOptions('[]')).toBeUndefined();
    expect(parseProductVariantOptions('{')).toBeUndefined();
    expect(parseProductVariantOptions('{"a":"1","b":"2","c":"3","d":"4","e":"5","f":"6"}')).toBeUndefined();
    expect(parseProductVariantOptions('{"Color":"Blue"," color ":"Red"}')).toBeUndefined();
  });

  it('rejects prototype keys, unsafe names and empty/oversized values', () => {
    expect(parseProductVariantOptions('{"__proto__":"x"}')).toBeUndefined();
    expect(parseProductVariantOptions('{"Color":"<script>"}')).toBeUndefined();
    expect(parseProductVariantOptions('{"Color":""}')).toBeUndefined();
    expect(parseProductVariantOptions(JSON.stringify({ Color: 'x'.repeat(81) }))).toBeUndefined();
  });
});
