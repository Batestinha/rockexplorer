import {it,expect,vi} from 'vitest';
import {refreshGrades} from '../src/refresh-grades.js';
it('retires the legacy grade writer without querying or mutating data',async()=>{
 const pool={query:vi.fn(),connect:vi.fn()};
 await expect(refreshGrades(pool as never,'historical-command')).rejects.toThrow(/retired/);
 expect(pool.query).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
});
