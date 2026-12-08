import { availableParallelism } from 'node:os';

import { downloadVerified } from '@kikiutils/scripts-kit/download';
import {
    execaParsed,
    run,
} from '@kikiutils/scripts-kit/exec';
import {
    configureAptRepository,
    removeAptRepository,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';
import { objectEntries } from 'ts-extras';

import {
    llvmMajor,
    nginxCompileFlags,
    nginxConfigureOptions,
    nginxLinkFlags,
    nginxSources,
} from '../../constants/nginx';

// Kept between runs: the compiler cache and the ThinLTO cache, which make a rebuild with unchanged sources a matter of seconds. The build directory has a fixed path because ccache finds nothing when the paths in a command change.
const cacheDir = new Path('/var/cache/linux-configs/nginx');
const buildDir = cacheDir.join('build');
const llvmBinDir = new Path(`/usr/lib/llvm-${llvmMajor}/bin`);
const llvmRepositoryName = 'linux-configs-llvm';
const jobs = availableParallelism();
const compileFlags = nginxCompileFlags.join(' ');
const linkFlags = [
    ...nginxLinkFlags,
    `-Wl,--thinlto-cache-dir=${cacheDir.join('thinlto').value}`,
    '-Wl,--thinlto-cache-policy=cache_size_bytes=1g',
].join(' ');

// The absolute compiler path keeps wrappers that sit on PATH under the name clang out of the build. The archive tools are LLVM's because the objects are bitcode, which binutils cannot index.
const buildEnv = {
    AR: llvmBinDir.join('llvm-ar').value,
    CC: `ccache ${llvmBinDir.join('clang').value}`,
    CCACHE_DIR: cacheDir.join('ccache').value,
    CCACHE_MAXSIZE: '1G',
    NM: llvmBinDir.join('llvm-nm').value,
    RANLIB: llvmBinDir.join('llvm-ranlib').value,
};

// As with run, standard output appears only in the error of a failed step and compiler warnings reach the terminal; not run itself, whose ignored standard input rules out the input xargs reads.
const runBuild = execa({
    env: buildEnv,
    stderr: 'inherit',
});

async function buildBrotli() {
    // Upstream builds with CMake only; compiling its sources directly saves installing CMake and Ninja. ngx_brotli looks for the sources in deps/brotli/c and for the archives in deps/brotli/out.
    const brotliDir = sourceDir('brotliModule').join('deps/brotli');
    await brotliDir.rm({
        force: true,
        recursive: true,
    });

    await sourceDir('brotli').rename(brotliDir);
    const outputDir = brotliDir.join('out');
    await outputDir.mkdir();
    for (const library of [
        'common',
        'enc',
    ]) {
        const libraryDir = brotliDir.join('c', library);
        const files = (await libraryDir.readdir()).filter((file) => file.endsWith('.c'));
        // One compiler process per file, as ccache does not cache a call that compiles several.
        await runBuild({ input: files.join('\n') })`xargs --max-procs ${jobs} -I {} ${buildEnv.CC.split(' ')} ${nginxCompileFlags} -I${brotliDir.join('c/include').value} -c ${libraryDir.join('{}').value} -o ${outputDir.join(`${library}-{}.o`).value}`;

        const objects = files.map((file) => outputDir.join(`${library}-${file}.o`).value);
        await runBuild`${buildEnv.AR} rcs ${outputDir.join(`libbrotli${library}.a`).value} ${objects}`;
    }
}

/**
 * Builds nginx with its libraries and returns the stripped binary and the directory of the configuration files the source ships. Both are in the returned build directory, which the caller removes when done with them.
 */
export async function buildNginx(versionCodename: string) {
    logger.info('Installing the build tools...');
    await updateAptIndex();
    // Kept afterwards: small, and ccache is what makes the next build fast.
    await run`apt-get install -y --no-install-recommends ccache make perl`;
    // An administrator's own apt.llvm.org source stays the only one: a second one with another key fails apt-get update.
    const addsRepository = !/Candidate: \d/.test((await execaParsed`apt-cache policy clang-${llvmMajor}`).stdout);

    let installedByBuild: string[] = [];
    try {
        if (addsRepository) {
            await configureAptRepository({
                architecture: 'amd64',
                components: 'main',
                keyChecksum: '8b2a587ffd672c4687e7581dad4b2f6c1bb2ad6b480cd9771ba2ff48e0b8c75d',
                keyUrl: 'https://apt.llvm.org/llvm-snapshot.gpg.key',
                name: llvmRepositoryName,
                suite: `llvm-toolchain-${versionCodename}-${llvmMajor}`,
                uri: `https://apt.llvm.org/${versionCodename}/`,
            });

            await updateAptIndex();
        }

        // Compared right around the installation: a difference taken over the whole build would also hold what an unattended upgrade installed meanwhile, and purge it.
        const installedBefore = await listPresentPackages();
        try {
            await run`apt-get install -y --no-install-recommends clang-${llvmMajor} lld-${llvmMajor} llvm-${llvmMajor} libc6-dev`;
        } finally {
            installedByBuild = [...(await listPresentPackages()).difference(installedBefore)];
        }

        await buildDir.rm({
            force: true,
            recursive: true,
        });

        await buildDir.makeDirectory(0o755);
        logger.info('Downloading the sources...');
        await fetchSources();

        logger.info('Building zstd and Brotli...');
        const zstdLibDir = sourceDir('zstd').join('lib');
        // The module only compresses; without decompression the Makefile also leaves out the legacy formats.
        await runBuild`make --directory ${zstdLibDir.value} --jobs ${jobs} libzstd.a CC=${buildEnv.CC} AR=${buildEnv.AR} CFLAGS=${compileFlags} ZSTD_LIB_DECOMPRESSION=0 ZSTD_LIB_DICTBUILDER=0`;
        await buildBrotli();

        logger.info(`Building ${nginxSources.nginx.directory} with ${nginxSources.openssl.directory}...`);
        const nginxDir = sourceDir('nginx');
        const runInNginxDir = runBuild({
            cwd: nginxDir.value,
            // Where the zstd module looks for zstd.h. Its ZSTD_LIB would also record the directory as an rpath, so the library path goes to the linker options instead.
            env: {
                ...buildEnv,
                ZSTD_INC: zstdLibDir.value,
            },
        });

        await runInNginxDir`./configure ${nginxConfigureOptions} --add-module=${sourceDir('headersMoreModule').value} --add-module=${sourceDir('brotliModule').value} --add-module=${sourceDir('zstdModule').value} --with-zlib=${sourceDir('zlib').value} --with-zlib-opt=${compileFlags} --with-pcre=${sourceDir('pcre2').value} --with-pcre-opt=${compileFlags} --with-openssl=${sourceDir('openssl').value} --with-openssl-opt=${`no-apps no-docs no-legacy no-tests enable-ktls --openssldir=/usr/lib/ssl ${compileFlags}`} --with-cc-opt=${compileFlags} --with-ld-opt=${`${linkFlags} -L${zstdLibDir.value}`}`;
        await runInNginxDir`make --jobs ${jobs}`;

        const binary = buildDir.join('nginx');
        await runBuild`${llvmBinDir.join('llvm-strip').value} --strip-all ${nginxDir.join('objs/nginx').value} -o ${binary.value}`;
        return {
            binary,
            buildDir,
            confDir: nginxDir.join('conf'),
        };
    } finally {
        try {
            if (installedByBuild.length > 0) {
                logger.info('Removing the build-only packages...');
                await run`apt-get remove --purge -y ${installedByBuild}`;
            }
        } finally {
            if (addsRepository) await removeAptRepository(llvmRepositoryName);
        }
    }
}

async function fetchSources() {
    for (const [name, source] of objectEntries(nginxSources)) {
        const archive = await downloadVerified(source.url, source.sha256, name);
        await execa({ input: archive })`tar --extract --gzip --directory ${buildDir.value}`;
    }
}

/** Any state with files on disk, so packages an interrupted installation left unpacked or half-configured are purged too. */
async function listPresentPackages() {
    const { stdout } = await execaParsed`dpkg-query --show --showformat ${`\${binary:Package}\t\${db:Status-Status}\n`}`;
    return new Set(stdout.split('\n').filter((line) => !/\t(?:config-files|not-installed)$/.test(line)).map((line) => line.split('\t')[0]!));
}

function sourceDir(name: keyof typeof nginxSources) {
    return buildDir.join(nginxSources[name].directory);
}
