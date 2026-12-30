// Usage: sudo scripts/kit/run.sh scripts/install/celluloid.ts

import { Command } from '@commander-js/extra-typings';
import { installMissingPackages } from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { installSettingsDefaults } from '../libs/gsettings';
import { setMarkedBlock } from '../libs/marked-block';
import { markApplied } from '../libs/state';

const desktopFile = 'io.github.celluloid_player.Celluloid.desktop';

new Command().description('Installs the Celluloid video player, a GNOME interface to mpv, from the distribution, without yt-dlp, which is only needed to play from sites such as YouTube, and makes it the default for every video type it opens. By default decodes on the GPU where possible and on the CPU otherwise. What a user chooses, as the default application or in its preferences, wins.').parse();

assertRoot();
await installMissingPackages([
    'celluloid',
    // Intel's decoding drivers, which Ubuntu's desktop leaves out; those of AMD come with Mesa and NVIDIA's with its own driver.
    'va-driver-all',
]);

await installSettingsDefaults('celluloid');

// Set explicitly, as browsers also register for some video types. The last entry for a type wins, so the administrator's own go below the block.
const mimeTypes = (await new Path('/usr/share/applications', desktopFile).readFile('utf8')).match(/^MimeType=(.*)$/m)?.[1]?.split(';').filter((type) => type.startsWith('video/'));
if (!mimeTypes?.length) throw new Error(`${desktopFile} lists no video types.`);
const mimeAppsPath = new Path('/etc/xdg/mimeapps.list');
await mimeAppsPath.replaceFile(
    setMarkedBlock(
        await mimeAppsPath.readFileIfExists('utf8') ?? '',
        'celluloid',
        `
[Default Applications]
${mimeTypes.map((type) => `${type}=${desktopFile}`).join('\n')}
`,
    ),
    { createMode: 0o644 },
);

await markApplied();
logger.success('Celluloid installed.');
