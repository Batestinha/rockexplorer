// Writes the files of the example installations into a directory, to be mounted as "fixtures":
//   npx tsx scripts/write-region-fixtures.ts /absolute/target/directory
import {isAbsolute} from 'node:path';
import {writeRegionFixtures} from '../services/geography-api/test/region-fixtures.js';
const target=process.argv[2];
if(!target||!isAbsolute(target))throw Error('Give the absolute directory to write the fixtures into');
console.info(JSON.stringify(writeRegionFixtures(target)));
