import {describe,expect,it} from 'vitest';
import {formatNaira} from './format';
describe('formatNaira',()=>{it('formats Nigerian naira amounts',()=>{expect(formatNaira(12500)).toContain('12,500');expect(formatNaira(12500)).toContain('₦');});});
