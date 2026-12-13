import * as migration_20261002_190042 from './20261002_190042';
import * as migration_20261003_190123 from './20261003_190123';
import * as migration_20261202_014319_hq from './20261202_014319_hq';
import * as migration_20261212_120000_client_portal from './20261212_120000_client_portal';

export const migrations = [
  {
    up: migration_20261002_190042.up,
    down: migration_20261002_190042.down,
    name: '20261002_190042',
  },
  {
    up: migration_20261003_190123.up,
    down: migration_20261003_190123.down,
    name: '20261003_190123',
  },
  {
    up: migration_20261202_014319_hq.up,
    down: migration_20261202_014319_hq.down,
    name: '20261202_014319_hq'
  },
  {
    up: migration_20261212_120000_client_portal.up,
    down: migration_20261212_120000_client_portal.down,
    name: '20261212_120000_client_portal'
  },
];
