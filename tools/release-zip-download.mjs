import { downloadReleaseZip } from './release-installer-download.mjs';

await downloadReleaseZip(process.argv.slice(2));
